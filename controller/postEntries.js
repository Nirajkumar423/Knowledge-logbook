/**
 * POST /api/entries
 */
function register(app, { useSupabase, supabase, db, requireAuth }) {
    app.post('/api/entries', requireAuth, async (req, res) => {
        const { title, author, type, rating, summary, category, date_read, tags } = req.body;

        if (!title || !type) {
            return res.status(400).json({ error: 'Title and type are required' });
        }

        try {
            if (useSupabase) {
                const { data: entry, error: insertErr } = await supabase
                    .from('entries')
                    .insert({
                        title,
                        author: author || null,
                        type,
                        rating: rating != null ? rating : null,
                        summary: summary || null,
                        category: category || null,
                        date_read: date_read || null,
                    })
                    .select('id')
                    .single();

                if (insertErr) throw insertErr;

                if (tags && Array.isArray(tags)) {
                    for (const tagName of tags) {
                        const trimmed = String(tagName).trim();
                        if (!trimmed) continue;

                        let tagId;
                        const { data: existing, error: selErr } = await supabase
                            .from('tags')
                            .select('id')
                            .eq('name', trimmed)
                            .maybeSingle();

                        if (selErr) throw selErr;

                        if (existing) {
                            tagId = existing.id;
                        } else {
                            const { data: created, error: tagErr } = await supabase
                                .from('tags')
                                .insert({ name: trimmed })
                                .select('id')
                                .single();
                            if (tagErr) throw tagErr;
                            tagId = created.id;
                        }

                        const { error: linkErr } = await supabase.from('entry_tags').insert({
                            entry_id: entry.id,
                            tag_id: tagId,
                        });
                        if (linkErr) throw linkErr;
                    }
                }

                return res.status(201).json({ message: 'Entry added successfully' });
            }

            try {
                db.exec('BEGIN IMMEDIATE');
                const insertEntry = db.prepare(`
                INSERT INTO entries (title, author, type, rating, summary, category, date_read)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `);
                const info = insertEntry.run(title, author, type, rating, summary, category, date_read);
                const entryId = Number(info.lastInsertRowid);

                if (tags && Array.isArray(tags)) {
                    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
                    const getTag = db.prepare('SELECT id FROM tags WHERE name = ?');
                    const insertEntryTag = db.prepare('INSERT INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');

                    for (const tagName of tags) {
                        const trimmedTag = tagName.trim();
                        if (trimmedTag) {
                            insertTag.run(trimmedTag);
                            const tag = getTag.get(trimmedTag);
                            insertEntryTag.run(entryId, Number(tag.id));
                        }
                    }
                }
                db.exec('COMMIT');
            } catch (txErr) {
                try {
                    db.exec('ROLLBACK');
                } catch (_) {
                    /* ignore */
                }
                throw txErr;
            }

            return res.status(201).json({ message: 'Entry added successfully' });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });
}

module.exports = { register };
