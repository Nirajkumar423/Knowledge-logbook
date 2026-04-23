/**
 * GET /api/stats
 */
function register(app, { useSupabase, supabase, db, requireAuth }) {
    app.get('/api/stats', requireAuth, async (req, res) => {
        try {
            if (useSupabase) {
                const { data: allEntries, error: allErr } = await supabase
                    .from('entries')
                    .select('type, category, rating');
                if (allErr) throw allErr;

                const list = allEntries || [];
                const totalEntries = list.length;

                const typeMap = {};
                for (const e of list) {
                    typeMap[e.type] = (typeMap[e.type] || 0) + 1;
                }
                const typeBreakdown = Object.entries(typeMap).map(([t, count]) => ({ type: t, count }));

                const catMap = {};
                for (const e of list) {
                    const c = e.category;
                    if (c && String(c).trim()) {
                        const key = String(c).trim();
                        catMap[key] = (catMap[key] || 0) + 1;
                    }
                }
                const topCategories = Object.entries(catMap)
                    .map(([category, count]) => ({ category, count }))
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 5);

                const rated = list.filter((e) => e.rating != null);
                const avg =
                    rated.length === 0 ? 0 : rated.reduce((s, e) => s + Number(e.rating), 0) / rated.length;

                return res.json({
                    totalEntries,
                    typeBreakdown,
                    topCategories,
                    averageRating: avg ? avg.toFixed(2) : '0.0',
                });
            }

            const totalEntries = db.prepare('SELECT COUNT(*) as count FROM entries').get().count;
            const typeBreakdown = db.prepare('SELECT type, COUNT(*) as count FROM entries GROUP BY type').all();
            const topCategories = db
                .prepare(
                    "SELECT category, COUNT(*) as count FROM entries WHERE category IS NOT NULL AND trim(category) != '' GROUP BY category ORDER BY count DESC LIMIT 5"
                )
                .all();
            const avgRating = db.prepare('SELECT AVG(rating) as avg FROM entries WHERE rating IS NOT NULL').get().avg;

            return res.json({
                totalEntries,
                typeBreakdown,
                topCategories,
                averageRating: avgRating ? avgRating.toFixed(2) : 0,
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });
}

module.exports = { register };
