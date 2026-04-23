/**
 * PUT /api/entries/:id
 */
function register(app, { useSupabase, supabase, db, requireAuth }) {
    app.put('/api/entries/:id', requireAuth, async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ error: 'Invalid entry id' });
        }

        const { title, author, type, rating, summary, category, date_read, tags } = req.body;

        if (!title || !type) {
            return res.status(400).json({ error: 'Title and type are required' });
        }

        try {
            if (useSupabase) {
                const { data: updated, error: upErr } = await supabase
                    .from('entries')
                    .update({
                        title,
                        author: author || null,
                        type,
                        rating: rating != null ? rating : null,
                        summary: summary || null,
                        category: category || null,
                        date_read: date_read || null,
                    })
                    .eq('id', id)
                    .select('id')
                    .maybeSingle();

                if (upErr) throw upErr;
                if (!updated) {
                    return res.status(404).json({ error: 'Entry not found' });
                }

                const { error: delErr } = await supabase.from('entry_tags').delete().eq('entry_id', id);
                if (delErr) throw delErr;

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
                            entry_id: id,
                            tag_id: tagId,
                        });
                        if (linkErr) throw linkErr;
                    }
                }

                return res.json({ message: 'Entry updated successfully' });
            }

            try {
                db.exec('BEGIN IMMEDIATE');
                const updateEntry = db.prepare(`
                UPDATE entries
                SET title = ?, author = ?, type = ?, rating = ?, summary = ?, category = ?, date_read = ?
                WHERE id = ?
            `);
                const info = updateEntry.run(title, author, type, rating, summary, category, date_read, id);
                if (!info.changes) {
                    db.exec('ROLLBACK');
                    return res.status(404).json({ error: 'Entry not found' });
                }

                db.prepare('DELETE FROM entry_tags WHERE entry_id = ?').run(id);

                if (tags && Array.isArray(tags)) {
                    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
                    const getTag = db.prepare('SELECT id FROM tags WHERE name = ?');
                    const insertEntryTag = db.prepare('INSERT INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');

                    for (const tagName of tags) {
                        const trimmedTag = tagName.trim();
                        if (trimmedTag) {
                            insertTag.run(trimmedTag);
                            const tag = getTag.get(trimmedTag);
                            insertEntryTag.run(id, Number(tag.id));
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

            return res.json({ message: 'Entry updated successfully' });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });
}

module.exports = { register };
