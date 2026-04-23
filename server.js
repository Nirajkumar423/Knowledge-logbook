require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');
const { attachAuthRoutes, requireAuth } = require('./lib/auth');
const { register: registerGetEntries } = require('./controller/getEntries');
const { register: registerPostEntries } = require('./controller/postEntries');
const { register: registerPutEntry } = require('./controller/putEntry');
const { register: registerGetStats } = require('./controller/getStats');

const app = express();
const port = process.env.PORT || 3000;

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const useSupabase = Boolean(supabaseUrl && supabaseKey);

let supabase = null;
let db = null;

if (useSupabase) {
    supabase = createClient(supabaseUrl, supabaseKey);
    console.log('Using Supabase for data storage.');
} else {
    let DatabaseSync;
    try {
        ({ DatabaseSync } = require('node:sqlite'));
    } catch (e) {
        console.error(
            'Local SQLite requires Node.js 22.13+ (built-in node:sqlite). Upgrade Node, or set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.'
        );
        process.exit(1);
    }
    const dbDir = path.join(__dirname, 'data');
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir);
    }
    db = new DatabaseSync(path.join(dbDir, 'reading_log.db'), { enableForeignKeyConstraints: true });
    db.exec(`
        CREATE TABLE IF NOT EXISTS entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            author TEXT,
            type TEXT NOT NULL,
            rating INTEGER,
            summary TEXT,
            category TEXT,
            date_added DATETIME DEFAULT CURRENT_TIMESTAMP,
            date_read DATE
        );
        CREATE TABLE IF NOT EXISTS tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL
        );
        CREATE TABLE IF NOT EXISTS entry_tags (
            entry_id INTEGER,
            tag_id INTEGER,
            FOREIGN KEY(entry_id) REFERENCES entries(id) ON DELETE CASCADE,
            FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY(entry_id, tag_id)
        );
    `);
    console.log('Supabase env not set; using local SQLite (./data/reading_log.db).');
    console.log('Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env to use Supabase.');
}

app.use(cors());
app.use(express.json());

attachAuthRoutes(app);

const apiContext = { useSupabase, supabase, db, requireAuth };
registerGetEntries(app, apiContext);
registerPostEntries(app, apiContext);
registerPutEntry(app, apiContext);
registerGetStats(app, apiContext);

app.use(express.static(path.join(__dirname, 'public')));

app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`);
});
