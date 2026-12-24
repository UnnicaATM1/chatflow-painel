let p = payload;
if (typeof p === 'string') { try { p = JSON.parse(p); } catch (x) { p = null; } }
if (!p || !Array.isArray(p.data)) { return { n: -1, l: [] }; }
return { n: p.data.length, l: p.data.filter(function (s) { return s && s.user_ns; }).map(function (s) {
  return { u: String(s.user_ns), p: String(s.phone || ''), c: String(s.channel || ''), t: String(s.last_message_at || s.last_interaction || '') };
}) };
