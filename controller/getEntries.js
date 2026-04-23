/**
 * GET /api/entries
 */
function register(app, { useSupabase, supabase, db, requireAuth }) {
    app.get('/api/entries', requireAuth, async (req, res) => {
        try {
            if (useSupabase) {
                const { data: entries, error: e1 } = await supabase
                    .from('entries')
                    .select('id, title, author, type, rating, summary, category, date_added, date_read')
                    .order('date_added', { ascending: false });
                if (e1) throw e1;

                const { data: linkRows, error: e2 } = await supabase
                    .from('entry_tags')
                    .select('entry_id, tags(name)');
                if (e2) throw e2;

                const tagsByEntry = {};
                for (const row of linkRows || []) {
                    const name = row.tags && row.tags.name;
                    if (!name) continue;
                    if (!tagsByEntry[row.entry_id]) tagsByEntry[row.entry_id] = [];
                    tagsByEntry[row.entry_id].push(name);
                }

                const out = (entries || []).map((e) => ({
                    ...e,
                    tags: (tagsByEntry[e.id] || []).join(','),
                }));
                return res.json(out);
            }

            const stmt = db.prepare(`
            SELECT e.*, GROUP_CONCAT(t.name) as tags
            FROM entries e
            LEFT JOIN entry_tags et ON e.id = et.entry_id
            LEFT JOIN tags t ON et.tag_id = t.id
            GROUP BY e.id
            ORDER BY e.date_added DESC
        `);
            return res.json(stmt.all());
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });
}

module.exports = { register };
