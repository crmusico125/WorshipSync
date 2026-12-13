import { sqlite } from './index'

// We use raw SQL for migrations in Commit 2 — simple and no extra tooling needed.
// In a later commit we can swap to drizzle-kit migrations if needed.

export function runMigrations(): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS songs (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      title            TEXT NOT NULL,
      artist           TEXT NOT NULL DEFAULT '',
      key              TEXT,
      tempo            TEXT CHECK(tempo IN ('slow','medium','fast')),
      ccli_number      TEXT,
      background_path  TEXT,
      theme_id         INTEGER,
      tags             TEXT NOT NULL DEFAULT '[]',
      created_at       TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sections (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      song_id     INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
      type        TEXT NOT NULL CHECK(type IN ('verse','chorus','bridge','pre-chorus','outro','intro','tag','interlude')),
      label       TEXT NOT NULL,
      lyrics      TEXT NOT NULL DEFAULT '',
      order_index INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS service_dates (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      date       TEXT NOT NULL UNIQUE,
      label      TEXT NOT NULL DEFAULT 'Regular Sunday',
      status     TEXT NOT NULL DEFAULT 'empty' CHECK(status IN ('empty','in-progress','ready')),
      notes      TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lineup_items (
      id                      INTEGER PRIMARY KEY AUTOINCREMENT,
      service_date_id         INTEGER NOT NULL REFERENCES service_dates(id) ON DELETE CASCADE,
      song_id                 INTEGER REFERENCES songs(id),
      order_index             INTEGER NOT NULL DEFAULT 0,
      selected_sections       TEXT NOT NULL DEFAULT '[]',
      override_theme_id       INTEGER,
      override_background_path TEXT
    );

    CREATE TABLE IF NOT EXISTS themes (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT NOT NULL,
      type         TEXT NOT NULL DEFAULT 'global' CHECK(type IN ('global','seasonal','per-song')),
      is_default   INTEGER NOT NULL DEFAULT 0,
      season_start TEXT,
      season_end   TEXT,
      settings     TEXT NOT NULL DEFAULT '{}',
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS song_usage (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      song_id         INTEGER NOT NULL REFERENCES songs(id),
      service_date_id INTEGER NOT NULL REFERENCES service_dates(id),
      used_at         TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sections_song_id     ON sections(song_id);
    CREATE INDEX IF NOT EXISTS idx_lineup_service_date  ON lineup_items(service_date_id);
    CREATE INDEX IF NOT EXISTS idx_lineup_song          ON lineup_items(song_id);
    CREATE INDEX IF NOT EXISTS idx_usage_song           ON song_usage(song_id);
    CREATE INDEX IF NOT EXISTS idx_usage_date           ON song_usage(service_date_id);
  `)

  // ── Migration: make song_id nullable + add item_type column ─────────────
  try {
    const cols = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string; notnull: number }[]
    const songIdCol = cols.find(c => c.name === 'song_id')
    const hasItemType = cols.some(c => c.name === 'item_type')

    if (songIdCol && songIdCol.notnull === 1) {
      // Recreate table to make song_id nullable and add item_type
      sqlite.exec(`
        CREATE TABLE lineup_items_new (
          id                       INTEGER PRIMARY KEY AUTOINCREMENT,
          service_date_id          INTEGER NOT NULL REFERENCES service_dates(id) ON DELETE CASCADE,
          song_id                  INTEGER REFERENCES songs(id),
          item_type                TEXT NOT NULL DEFAULT 'song',
          order_index              INTEGER NOT NULL DEFAULT 0,
          selected_sections        TEXT NOT NULL DEFAULT '[]',
          override_theme_id        INTEGER,
          override_background_path TEXT
        );
        INSERT INTO lineup_items_new (id, service_date_id, song_id, item_type, order_index, selected_sections, override_theme_id, override_background_path)
          SELECT id, service_date_id, song_id, ${hasItemType ? 'item_type' : "'song'"}, order_index, selected_sections, override_theme_id, override_background_path
          FROM lineup_items;
        DROP TABLE lineup_items;
        ALTER TABLE lineup_items_new RENAME TO lineup_items;
        CREATE INDEX IF NOT EXISTS idx_lineup_service_date ON lineup_items(service_date_id);
        CREATE INDEX IF NOT EXISTS idx_lineup_song ON lineup_items(song_id);
      `)
      console.log('[db] migration: recreated lineup_items with nullable song_id and item_type')
    } else if (!hasItemType) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN item_type TEXT NOT NULL DEFAULT 'song'`)
      console.log('[db] migration: added item_type column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items):', e)
  }

  // ── Migration: add notes column to lineup_items ──────────────────────────
  try {
    const cols2 = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!cols2.some(c => c.name === 'notes')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN notes TEXT`)
      console.log('[db] migration: added notes column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items notes):', e)
  }

  // ── Migration: first-class lineup item types (title, scripture_ref, media_path) ──
  try {
    const cols3 = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    const hasTitle       = cols3.some(c => c.name === 'title')
    const hasScriptureRef = cols3.some(c => c.name === 'scripture_ref')
    const hasMediaPath   = cols3.some(c => c.name === 'media_path')

    if (!hasTitle)        sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN title TEXT`)
    if (!hasScriptureRef) sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN scripture_ref TEXT`)
    if (!hasMediaPath)    sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN media_path TEXT`)

    if (!hasTitle || !hasScriptureRef || !hasMediaPath) {
      console.log('[db] migration: added title/scripture_ref/media_path columns to lineup_items')

      // Migrate fake Scripture songs → scripture lineup items
      const scriptureItems = sqlite.prepare(`
        SELECT li.id, li.song_id, s.title
        FROM lineup_items li
        JOIN songs s ON s.id = li.song_id
        WHERE s.artist = 'Scripture'
      `).all() as { id: number; song_id: number; title: string }[]

      const getSections = sqlite.prepare(`SELECT label, lyrics, order_index FROM sections WHERE song_id = ? ORDER BY order_index`)
      const updateScripture = sqlite.prepare(`
        UPDATE lineup_items SET item_type = 'scripture', title = ?, scripture_ref = ?, song_id = NULL WHERE id = ?
      `)
      for (const row of scriptureItems) {
        const secs = getSections.all(row.song_id) as { label: string; lyrics: string; order_index: number }[]
        const verses = secs.map(s => ({ label: s.label, text: s.lyrics }))
        updateScripture.run(row.title, JSON.stringify({ verses }), row.id)
      }
      if (scriptureItems.length > 0)
        console.log(`[db] migration: converted ${scriptureItems.length} scripture fake-songs to lineup items`)

      // Migrate fake Media songs → media lineup items
      const mediaItems = sqlite.prepare(`
        SELECT li.id, li.song_id, s.title, s.background_path
        FROM lineup_items li
        JOIN songs s ON s.id = li.song_id
        WHERE s.artist = 'Media'
      `).all() as { id: number; song_id: number; title: string; background_path: string | null }[]

      const updateMedia = sqlite.prepare(`
        UPDATE lineup_items SET item_type = 'media', title = ?, media_path = ?, song_id = NULL WHERE id = ?
      `)
      for (const row of mediaItems) {
        updateMedia.run(row.title, row.background_path, row.id)
      }
      if (mediaItems.length > 0)
        console.log(`[db] migration: converted ${mediaItems.length} media fake-songs to lineup items`)

    }

    // Always clean up any remaining fake Scripture/Media songs (idempotent)
    const deleted = sqlite.prepare(`DELETE FROM songs WHERE artist IN ('Scripture', 'Media')`).run()
    if (deleted.changes > 0)
      console.log(`[db] migration: cleaned up ${deleted.changes} orphaned Scripture/Media fake songs`)
  } catch (e) {
    console.error('[db] migration error (lineup_items first-class types):', e)
  }

  // ── Migration: add item_style column to lineup_items ────────────────────
  try {
    const colsStyle = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!colsStyle.some(c => c.name === 'item_style')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN item_style TEXT`)
      console.log('[db] migration: added item_style column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items item_style):', e)
  }

  // ── Migration: add section_order column to lineup_items ─────────────────
  try {
    const cols4 = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!cols4.some(c => c.name === 'section_order')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN section_order TEXT`)
      console.log('[db] migration: added section_order column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items section_order):', e)
  }

  // ── Migration: add image_scale_mode column to lineup_items ─────────────
  try {
    const colsScale = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!colsScale.some(c => c.name === 'image_scale_mode')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN image_scale_mode TEXT DEFAULT 'contain'`)
      console.log('[db] migration: added image_scale_mode column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items image_scale_mode):', e)
  }

  // ── Migration: add copyright column to songs ────────────────────────────
  try {
    const songCols = sqlite.prepare("PRAGMA table_info(songs)").all() as { name: string }[]
    if (!songCols.some(c => c.name === 'copyright')) {
      sqlite.exec(`ALTER TABLE songs ADD COLUMN copyright TEXT`)
      console.log('[db] migration: added copyright column to songs')
    }
  } catch (e) {
    console.error('[db] migration error (songs copyright):', e)
  }

  // ── Migration: add style_overrides column to songs ───────────────────────
  try {
    const songCols2 = sqlite.prepare("PRAGMA table_info(songs)").all() as { name: string }[]
    if (!songCols2.some(c => c.name === 'style_overrides')) {
      sqlite.exec(`ALTER TABLE songs ADD COLUMN style_overrides TEXT`)
      console.log('[db] migration: added style_overrides column to songs')
    }
  } catch (e) {
    console.error('[db] migration error (songs style_overrides):', e)
  }

  // ── Migration: add media_collection column to lineup_items ──────────────
  try {
    const colsMediaCollection = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!colsMediaCollection.some(c => c.name === 'media_collection')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN media_collection TEXT`)
      console.log('[db] migration: added media_collection column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items media_collection):', e)
  }

  // ── Migration: add music_player_dir column to lineup_items ──────────────
  try {
    const colsMusicPlayer = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!colsMusicPlayer.some(c => c.name === 'music_player_dir')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN music_player_dir TEXT`)
      console.log('[db] migration: added music_player_dir column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items music_player_dir):', e)
  }

  // ── Migration: add sync_uuid column to songs and service_dates ──────────
  try {
    const songCols3 = sqlite.prepare("PRAGMA table_info(songs)").all() as { name: string }[]
    if (!songCols3.some(c => c.name === 'sync_uuid')) {
      sqlite.exec(`ALTER TABLE songs ADD COLUMN sync_uuid TEXT`)
      sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_sync_uuid ON songs(sync_uuid) WHERE sync_uuid IS NOT NULL`)
      console.log('[db] migration: added sync_uuid column to songs')
    }
  } catch (e) {
    console.error('[db] migration error (songs sync_uuid):', e)
  }

  try {
    const serviceCols = sqlite.prepare("PRAGMA table_info(service_dates)").all() as { name: string }[]
    if (!serviceCols.some(c => c.name === 'sync_uuid')) {
      sqlite.exec(`ALTER TABLE service_dates ADD COLUMN sync_uuid TEXT`)
      sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_service_dates_sync_uuid ON service_dates(sync_uuid) WHERE sync_uuid IS NOT NULL`)
      console.log('[db] migration: added sync_uuid column to service_dates')
    }
  } catch (e) {
    console.error('[db] migration error (service_dates sync_uuid):', e)
  }

  // ── Migration: Sync Workspace tables ─────────────────────────────────────
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS sync_import_log (
        id                     INTEGER PRIMARY KEY AUTOINCREMENT,
        sync_uuid              TEXT NOT NULL,
        version                INTEGER NOT NULL,
        package_filename       TEXT NOT NULL,
        imported_at            TEXT NOT NULL DEFAULT (datetime('now')),
        source_device_id       TEXT NOT NULL,
        source_device_name     TEXT NOT NULL,
        checksum               TEXT NOT NULL,
        local_service_date_id  INTEGER REFERENCES service_dates(id)
      );
      CREATE INDEX IF NOT EXISTS idx_sync_import_log_sync_uuid ON sync_import_log(sync_uuid);

      CREATE TABLE IF NOT EXISTS sync_known_assets (
        checksum      TEXT PRIMARY KEY,
        absolute_path TEXT NOT NULL,
        kind          TEXT NOT NULL CHECK(kind IN ('image','audio','video'))
      );
    `)
  } catch (e) {
    console.error('[db] migration error (sync workspace tables):', e)
  }

  // ── Migration: cascade-delete lineup_items/song_usage rows when their song is deleted ──
  // song_id originally had no ON DELETE action, so with `PRAGMA foreign_keys = ON`
  // (set in db/index.ts) deleting any song that had ever been added to a lineup or
  // logged as used threw a FOREIGN KEY constraint error — songs:delete silently failed.
  try {
    const lineupFks = sqlite.prepare("PRAGMA foreign_key_list(lineup_items)").all() as { table: string; from: string; on_delete: string }[]
    const lineupSongFk = lineupFks.find(fk => fk.table === 'songs' && fk.from === 'song_id')
    if (lineupSongFk && lineupSongFk.on_delete !== 'CASCADE') {
      sqlite.exec(`
        CREATE TABLE lineup_items_cascade (
          id                       INTEGER PRIMARY KEY AUTOINCREMENT,
          service_date_id          INTEGER NOT NULL REFERENCES service_dates(id) ON DELETE CASCADE,
          song_id                  INTEGER REFERENCES songs(id) ON DELETE CASCADE,
          item_type                TEXT NOT NULL DEFAULT 'song',
          order_index              INTEGER NOT NULL DEFAULT 0,
          selected_sections        TEXT NOT NULL DEFAULT '[]',
          override_theme_id        INTEGER,
          override_background_path TEXT,
          notes                    TEXT,
          title                    TEXT,
          scripture_ref            TEXT,
          media_path               TEXT,
          section_order            TEXT,
          item_style               TEXT,
          image_scale_mode         TEXT DEFAULT 'contain',
          media_collection         TEXT,
          music_player_dir         TEXT
        );
        INSERT INTO lineup_items_cascade (
          id, service_date_id, song_id, item_type, order_index, selected_sections,
          override_theme_id, override_background_path, notes, title, scripture_ref,
          media_path, section_order, item_style, image_scale_mode, media_collection, music_player_dir
        )
        SELECT
          id, service_date_id, song_id, item_type, order_index, selected_sections,
          override_theme_id, override_background_path, notes, title, scripture_ref,
          media_path, section_order, item_style, image_scale_mode, media_collection, music_player_dir
        FROM lineup_items;
        DROP TABLE lineup_items;
        ALTER TABLE lineup_items_cascade RENAME TO lineup_items;
        CREATE INDEX IF NOT EXISTS idx_lineup_service_date ON lineup_items(service_date_id);
        CREATE INDEX IF NOT EXISTS idx_lineup_song ON lineup_items(song_id);
      `)
      console.log('[db] migration: added ON DELETE CASCADE to lineup_items.song_id')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items song cascade):', e)
  }

  try {
    const usageFks = sqlite.prepare("PRAGMA foreign_key_list(song_usage)").all() as { table: string; from: string; on_delete: string }[]
    const usageSongFk = usageFks.find(fk => fk.table === 'songs' && fk.from === 'song_id')
    if (usageSongFk && usageSongFk.on_delete !== 'CASCADE') {
      sqlite.exec(`
        CREATE TABLE song_usage_cascade (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          song_id         INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
          service_date_id INTEGER NOT NULL REFERENCES service_dates(id),
          used_at         TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO song_usage_cascade (id, song_id, service_date_id, used_at)
          SELECT id, song_id, service_date_id, used_at FROM song_usage;
        DROP TABLE song_usage;
        ALTER TABLE song_usage_cascade RENAME TO song_usage;
        CREATE INDEX IF NOT EXISTS idx_usage_song ON song_usage(song_id);
        CREATE INDEX IF NOT EXISTS idx_usage_date ON song_usage(service_date_id);
      `)
      console.log('[db] migration: added ON DELETE CASCADE to song_usage.song_id')
    }
  } catch (e) {
    console.error('[db] migration error (song_usage song cascade):', e)
  }

  // ── Migration: add custom_text column to lineup_items ───────────────────
  try {
    const colsCustomText = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!colsCustomText.some(c => c.name === 'custom_text')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN custom_text TEXT`)
      console.log('[db] migration: added custom_text column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items custom_text):', e)
  }

  // ── Migration: add display_routing column to lineup_items ───────────────
  try {
    const colsDisplayRouting = sqlite.prepare("PRAGMA table_info(lineup_items)").all() as { name: string }[]
    if (!colsDisplayRouting.some(c => c.name === 'display_routing')) {
      sqlite.exec(`ALTER TABLE lineup_items ADD COLUMN display_routing TEXT`)
      console.log('[db] migration: added display_routing column to lineup_items')
    }
  } catch (e) {
    console.error('[db] migration error (lineup_items display_routing):', e)
  }

  console.log('[db] migrations complete')
}