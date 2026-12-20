#!/usr/bin/env node
// vibe-wrapped — your year of AI coding (Claude Code + Codex + Cursor), roasted, in your terminal.
// Reads ~/.claude, ~/.codex and Cursor's local chat database on THIS machine. Nothing is uploaded.
// Optional: your own `claude` CLI writes the jokes (gets only summary numbers).
// Optional: the share page gets your numbers in the URL #fragment, which never reaches a server.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

const SITE = process.env.WRAPPED_SITE || '__SITE__';
const SITE_URL = SITE.startsWith('__') ? 'https://vibe-wrapped-2026.vercel.app' : SITE;
const REPO = 'https://github.com/snehaa-eth/vibe-wrapped';

const args = process.argv.slice(2);
const flag = f => args.includes(f);
const opt = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
if (flag('-h') || flag('--help')) {
  console.log(`vibe-wrapped — your AI coding year (Claude Code, Codex, Cursor), roasted.

  --sample        play with made-up data
  --year 2026     pick a year (default: this year)
  --no-ai         skip the live roast from your own claude
  --auto          auto-play, no key presses
  --json          print the stats as JSON and exit
  --link          print your share/video link and exit

  keys: Enter / Space / → next · ← back · 1-4 quizzes · q quit`);
  process.exit(0);
}
const YEAR = +opt('--year', new Date().getFullYear());
const AUTO = flag('--auto');
const HOME = os.homedir();

/* ───────────────────────── reading helpers ───────────────────────── */
const C = () => new Map();
const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const base = p => (p || '').replace(/[\/\\]+$/, '').split(/[\/\\]/).pop() || p;
const dayKey = ts => `${ts.getFullYear()}-${String(ts.getMonth() + 1).padStart(2, '0')}-${String(ts.getDate()).padStart(2, '0')}`;

function walk(dir, acc) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, acc); else if (e.name.endsWith('.jsonl')) acc.push(p); }
  return acc;
}
async function eachLine(file, fn, onBytes) {
  const dec = new StringDecoder('utf8'); let buf = '';
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
    onBytes(chunk.length); buf += dec.write(chunk);
    let s = 0, i; while ((i = buf.indexOf('\n', s)) !== -1) { fn(buf.slice(s, i)); s = i + 1; }
    buf = buf.slice(s);
  }
  buf += dec.end(); if (buf) fn(buf);
}

function newSrc(key, name) {
  return { key, name, sessions: 0, prompts: [], messages: 0, tools: C(), shell: C(), sh: { total: 0, sed: 0, sedi: 0, awk: 0 },
    models: C(), projects: C(), hours: new Array(24).fill(0), days: C(), tokens: 0, out: 0, lines: 0, exts: C(), files: new Set(),
    agents: C(), skills: C(), thinkMs: 0, longest: null, limitPct: 0, users: new Set() };
}
const act = (S, ts, n = 1) => { S.hours[ts.getHours()] += n; inc(S.days, dayKey(ts), n); };

// every tool, from every product, mapped to one vocabulary
const NORM = {
  Bash: 'Shell', exec_command: 'Shell', shell: 'Shell', local_shell: 'Shell', run_terminal_cmd: 'Shell', run_terminal_command: 'Shell', run_terminal_cmd_v2: 'Shell',
  Read: 'Read', read_file: 'Read', read_file_v2: 'Read', view_image: 'Read', NotebookRead: 'Read',
  Edit: 'Edit', MultiEdit: 'Edit', Write: 'Edit', NotebookEdit: 'Edit', apply_patch: 'Edit', search_replace: 'Edit', edit_file: 'Edit', edit_file_v2: 'Edit', write: 'Edit', delete_file: 'Edit', reapply: 'Edit',
  Grep: 'Search', Glob: 'Search', LS: 'Search', grep: 'Search', grep_search: 'Search', codebase_search: 'Search', file_search: 'Search', list_dir: 'Search', glob_file_search: 'Search', list_dir_v2: 'Search',
  Agent: 'Sub-agents', Task: 'Sub-agents', WebSearch: 'Web', WebFetch: 'Web', web_search: 'Web', fetch_url: 'Web',
  TodoWrite: 'Todo lists', todo_write: 'Todo lists', update_plan: 'Todo lists', read_lints: 'Lint checks', write_stdin: null,
};
const tool = (S, name) => {
  if (!name) return;
  let n = name.startsWith('mcp__') ? 'MCP: ' + (name.split('__')[1] || name) : name.startsWith('mcp_') ? 'MCP: ' + name.split('_')[1] : (name in NORM ? NORM[name] : name);
  if (n) inc(S.tools, n);
};

// count every command inside a shell string: `cd x && sed -i ... | grep y` → sed, grep
const SKIP_CMD = new Set(['cd', 'export', 'set', 'unset', 'for', 'if', 'while', 'until', 'do', 'then', 'done', 'fi', 'else', 'elif', 'echo', 'printf', 'source', '.', 'time', 'sudo', 'env', 'nohup', 'exec', 'command', 'true', 'false', 'case', 'esac', 'in', 'local', 'return', 'exit', 'wait', 'sleep', 'trap', 'test', '[', '[[', '{', '}', 'function', 'select']);
function countCmds(cmd, S) {
  if (!cmd || typeof cmd !== 'string') return;
  const clean = cmd
    .replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\s*\1[ \t]*(?=\n|$)/g, ' ')  // heredoc bodies
    .replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""')                // quoted text
    .replace(/\$\((?:[^()]|\([^()]*\))*\)/g, ' ');                                 // $(subshells)
  for (const seg of clean.split(/&&|\|\||;|\||\n|\(|\)/)) {
    const w = seg.trim().split(/\s+/); let j = 0;
    while (j < w.length && (/^[A-Za-z_]\w*=/.test(w[j]) || SKIP_CMD.has(w[j]) || w[j] === 'xargs' || (w[j - 1] === 'xargs' && w[j].startsWith('-')))) j++;
    const t = w[j];
    if (!t || !/^[\w.\/~+-]+$/.test(t) || /^[-\d.]/.test(t) || t.length > 40) continue;
    const name = base(t).slice(0, 18);
    if (!name || /^\d/.test(name)) continue;
    inc(S.shell, name); S.sh.total++;
    if (name === 'sed' || name === 'gsed') { S.sh.sed++; if (w.slice(j + 1).some(x => /^-[a-zA-Z]*i/.test(x))) S.sh.sedi++; }
    if (name === 'awk' || name === 'gawk') S.sh.awk++;
  }
}
const userFromCwd = cwd => { const m = (cwd || '').match(/^\/(?:Users|home)\/([^/]+)/) || (cwd || '').match(/^[A-Z]:\\Users\\([^\\]+)/i); return m ? m[1] : ''; };

/* ───────────────────────── Claude Code ───────────────────────── */
async function readClaude(year, prog) {
  const ROOT = path.join(HOME, '.claude');
  if (!fs.existsSync(ROOT)) return null;
  const files = walk(path.join(ROOT, 'projects'), []);
  const total = files.reduce((s, f) => { try { return s + fs.statSync(f).size; } catch { return s; } }, 0) || 1; let done = 0;
  const S = newSrc('claude', 'Claude Code');
  const seen = new Set(), sessions = new Map();
  for (const f of files) {
    await eachLine(f, line => {
      if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) return;
      if (line.includes('"tool_use_id"') && !line.includes('"type":"assistant"')) return;
      let d; try { d = JSON.parse(line); } catch { return; }
      const ts = new Date(d.timestamp); if (isNaN(ts) || ts.getFullYear() !== year) return;
      const u = userFromCwd(d.cwd); if (u) S.users.add(u);
      let s = sessions.get(d.sessionId);
      if (!s) { s = { last: ts, proj: base(d.cwd || '?'), active: 0 }; sessions.set(d.sessionId, s); }
      const gap = (ts - s.last) / 1000; if (gap > 0 && gap < 1800) s.active += gap; if (ts > s.last) s.last = ts;
      const m = d.message || {};
      if (d.type !== 'assistant') {
        if (d.isSidechain || d.isMeta) return;
        let c = m.content;
        if (Array.isArray(c)) c = c.filter(b => b && b.type === 'text').map(b => b.text).join(' ');
        if (typeof c === 'string') { c = c.trim(); if (c && !/^(<|Caveat:|\[Request interrupted|This session is being continued)/.test(c)) S.prompts.push(c.slice(0, 600)); }
        return;
      }
      if (!seen.has(m.id)) {
        seen.add(m.id); S.messages++;
        const us = m.usage || {};
        S.tokens += (us.input_tokens || 0) + (us.output_tokens || 0) + (us.cache_read_input_tokens || 0) + (us.cache_creation_input_tokens || 0);
        S.out += us.output_tokens || 0;
        S.thinkMs += d.thinkingDurationMs || 0;
        if (m.model && !m.model.startsWith('<')) inc(S.models, m.model);
        inc(S.projects, s.proj); act(S, ts);
      }
      for (const c of m.content || []) {
        if (!c || c.type !== 'tool_use') continue;
        const inp = c.input || {};
        tool(S, c.name);
        if (c.name === 'Bash') countCmds(inp.command, S);
        else if (c.name === 'Agent' || c.name === 'Task') inc(S.agents, inp.subagent_type || 'general-purpose');
        else if (c.name === 'Skill') inc(S.skills, inp.skill || '?');
        else if (c.name === 'Write' || c.name === 'Edit' || c.name === 'MultiEdit') {
          const p = inp.file_path || ''; S.files.add(p);
          inc(S.exts, (p.match(/\.[a-z0-9]+$/i) || [base(p)])[0].toLowerCase());
          const body = inp.content || inp.new_string || ''; if (body) S.lines += body.split('\n').length;
        }
      }
    }, n => { done += n; prog(done / total); });
  }
  const hist = path.join(ROOT, 'history.jsonl');
  if (fs.existsSync(hist)) {
    const have = new Set(S.prompts);
    await eachLine(hist, line => { try { const h = JSON.parse(line); if (new Date(h.timestamp).getFullYear() !== year) return; const t = (h.display || '').trim(); if (t && !have.has(t)) { have.add(t); S.prompts.push(t.slice(0, 600)); } } catch {} }, () => {});
  }
  S.sessions = sessions.size;
  for (const s of sessions.values()) if (!S.longest || s.active > S.longest.active) S.longest = { active: s.active, proj: s.proj };
  // stats-cache keeps yearly totals after old transcripts are cleaned up
  let cache = null; try { cache = JSON.parse(fs.readFileSync(path.join(ROOT, 'stats-cache.json'), 'utf8')); } catch {}
  if (cache) {
    let cs = 0, cm = 0;
    for (const r of cache.dailyActivity || []) if (String(r.date).startsWith(String(year))) { S.days.set(r.date, Math.max(S.days.get(r.date) || 0, r.messageCount || 0)); cs += r.sessionCount || 0; cm += r.messageCount || 0; }
    S.sessions = Math.max(S.sessions, cs); S.messages = Math.max(S.messages, cm);
    if (String(cache.firstSessionDate || '').startsWith(String(year))) {
      let t = 0, o = 0; const mm = C();
      for (const [mod, u] of Object.entries(cache.modelUsage || {})) { t += (u.inputTokens || 0) + (u.outputTokens || 0) + (u.cacheReadInputTokens || 0) + (u.cacheCreationInputTokens || 0); o += u.outputTokens || 0; mm.set(mod, u.outputTokens || 0); }
      if (t > S.tokens) { S.tokens = t; S.out = o; }
      if (!S.models.size) S.models = mm;
    }
    if (!S.hours.some(Boolean) && cache.hourCounts) for (const [h, v] of Object.entries(cache.hourCounts)) S.hours[+h] = v;
  }
  return S.sessions || S.messages ? S : null;
}

/* ───────────────────────── Codex ───────────────────────── */
async function readCodex(year, prog) {
  const ROOT = path.join(HOME, '.codex');
  if (!fs.existsSync(ROOT)) return null;
  const files = [...walk(path.join(ROOT, 'sessions'), []), ...walk(path.join(ROOT, 'archived_sessions'), [])];
  if (!files.length) return null;
  const total = files.reduce((s, f) => { try { return s + fs.statSync(f).size; } catch { return s; } }, 0) || 1; let done = 0;
  const S = newSrc('codex', 'Codex');
  for (const f of files) {
    let proj = '?', inYear = false, maxTok = 0, maxOut = 0, last = null, active = 0;
    await eachLine(f, line => {
      if (line.length > 300000) return; // giant tool outputs / compactions
      let d; try { d = JSON.parse(line); } catch { return; }
      const p = d.payload || {};
      if (d.type === 'session_meta') { proj = base(p.cwd || '?'); const u = userFromCwd(p.cwd); if (u) S.users.add(u); return; }
      const ts = new Date(d.timestamp); if (isNaN(ts) || ts.getFullYear() !== year) return;
      inYear = true;
      if (last) { const g = (ts - last) / 1000; if (g > 0 && g < 1800) active += g; } if (!last || ts > last) last = ts;
      if (d.type === 'turn_context') { if (p.model) inc(S.models, p.model); return; }
      if (d.type === 'event_msg') {
        if (p.type === 'user_message') { const t = String(p.message || '').trim(); if (t && !t.startsWith('<')) S.prompts.push(t.slice(0, 600)); act(S, ts); inc(S.projects, proj); }
        else if (p.type === 'agent_message') { S.messages++; act(S, ts); inc(S.projects, proj); }
        else if (p.type === 'agent_reasoning') S.thinkMs += 0;
        else if (p.type === 'token_count') {
          const u = p.info?.total_token_usage; if (u) { maxTok = Math.max(maxTok, u.total_tokens || 0); maxOut = Math.max(maxOut, u.output_tokens || 0); }
          const pct = p.rate_limits?.primary?.used_percent; if (typeof pct === 'number') S.limitPct = Math.max(S.limitPct, pct);
        }
        return;
      }
      if (d.type === 'response_item') {
        if (p.type === 'function_call' && p.name !== 'write_stdin') {
          tool(S, p.name); act(S, ts);
          if (/^(exec_command|shell|local_shell|container\.exec)$/.test(p.name)) {
            let a = {}; try { a = JSON.parse(p.arguments || '{}'); } catch {}
            let c = a.cmd ?? a.command; if (Array.isArray(c)) c = c[c.length - 1]; countCmds(c, S);
          }
        } else if (p.type === 'custom_tool_call') {
          tool(S, p.name); act(S, ts);
          if (p.name === 'apply_patch') for (const l of String(p.input || '').split('\n')) {
            const fm = l.match(/^\*\*\* (?:Update|Add) File: (.+)$/);
            if (fm) { S.files.add(fm[1]); inc(S.exts, (fm[1].match(/\.[a-z0-9]+$/i) || [base(fm[1])])[0].toLowerCase()); }
            else if (l.startsWith('+') && !l.startsWith('+++')) S.lines++;
          }
        } else if (p.type === 'local_shell_call') { tool(S, 'shell'); countCmds((p.action?.command || []).slice(-1)[0], S); }
      }
    }, n => { done += n; prog(done / total); });
    if (inYear) { S.sessions++; S.tokens += maxTok; S.out += maxOut; if (!S.longest || active > S.longest.active) S.longest = { active, proj }; }
  }
  return S.sessions ? S : null;
}

/* ───────────────────────── Cursor ───────────────────────── */
function cursorDb() {
  return [path.join(HOME, 'Library/Application Support/Cursor/User/globalStorage/state.vscdb'),
    path.join(HOME, '.config/Cursor/User/globalStorage/state.vscdb'),
    path.join(process.env.APPDATA || path.join(HOME, 'AppData/Roaming'), 'Cursor/User/globalStorage/state.vscdb')].find(p => fs.existsSync(p));
}
function sqliteJson(db, sql) {
  return new Promise(res => {
    let out = '', p;
    try { p = spawn('sqlite3', ['-readonly', '-json', db, sql], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return res(null); }
    p.on('error', () => res(null)); p.stdout.setEncoding('utf8'); p.stdout.on('data', d => out += d);
    p.on('close', code => { if (code !== 0) return res(null); try { res(out.trim() ? JSON.parse(out) : []); } catch { res(null); } });
  });
}
async function readCursor(year, prog) {
  const db = cursorDb(); if (!db) return null;
  const J = "json_extract(value,'$.";
  const comps = await sqliteJson(db, `select substr(key,14) id, ${J}createdAt') a, coalesce(json_array_length(${J}fullConversationHeadersOnly')),0)+coalesce(json_array_length(${J}conversation')),0) n from cursorDiskKV where key like 'composerData:%' and json_valid(value)`);
  if (!comps) return null;
  prog(0.15);
  let tick = 0.15; const iv = setInterval(() => { tick = Math.min(0.95, tick + 0.02); prog(tick); }, 300);
  const rows = await sqliteJson(db, `select substr(key,10,36) c, ${J}type') t, ${J}createdAt') at, ${J}toolFormerData.name') n,
    case when ${J}toolFormerData.name') like 'run_terminal%' and json_valid(${J}toolFormerData.params')) then json_extract(${J}toolFormerData.params'),'$.command') end cmd,
    ${J}modelInfo.modelName') m, ${J}tokenCount.inputTokens') ti, ${J}tokenCount.outputTokens') tx,
    case when ${J}type')=1 then substr(${J}text'),1,600) end txt
    from cursorDiskKV where key like 'bubbleId:%' and length(value)>2 and json_valid(value)`);
  clearInterval(iv);
  const S = newSrc('cursor', 'Cursor');
  const made = new Map(comps.map(c => [c.id, c.a]));
  const active = new Set();
  for (const c of comps) if (c.n > 0 && c.a && new Date(c.a).getFullYear() === year) active.add(c.id);
  for (const r of rows || []) {
    const ts = new Date(r.at || made.get(r.c) || NaN); if (isNaN(ts) || ts.getFullYear() !== year) continue;
    active.add(r.c); act(S, ts);
    if (r.t === 1) { const t = String(r.txt || '').trim(); if (t) S.prompts.push(t); }
    else { S.messages++; if (r.m) inc(S.models, r.m === 'default' ? 'cursor-auto' : r.m); }
    if (r.n) { tool(S, r.n); if (r.cmd) countCmds(r.cmd, S); }
    S.tokens += (r.ti || 0) + (r.tx || 0); S.out += r.tx || 0;
  }
  S.sessions = active.size;
  prog(1);
  return S.sessions ? S : null;
}

/* ───────────────────────── merge everything ───────────────────────── */
function merge(srcs, year) {
  srcs = srcs.filter(Boolean);
  const all = newSrc('all', 'All');
  for (const S of srcs) {
    for (const k of ['tools', 'shell', 'models', 'projects', 'days', 'exts', 'agents', 'skills']) for (const [a, b] of S[k]) inc(all[k], a, b);
    S.hours.forEach((v, i) => all.hours[i] += v);
    for (const k of ['sed', 'sedi', 'awk', 'total']) all.sh[k] += S.sh[k];
    all.prompts.push(...S.prompts); all.messages += S.messages; all.sessions += S.sessions; all.tokens += S.tokens; all.out += S.out;
    all.lines += S.lines; S.files.forEach(f => all.files.add(f)); all.thinkMs += S.thinkMs; S.users.forEach(u => all.users.add(u));
    if (S.longest && (!all.longest || S.longest.active > all.longest.active)) all.longest = S.longest;
  }
  const STOP = new Set("the a an to and of in for is it this that on with my me i you be can do are at as so we it's if or not but what just how all from have will your there then them make use need want also get by now please like should its these those was one any some they too only give tell were been has had into out about our than more very i'm don't dont its it’s".split(' '));
  let please = 0, thanks = 0, swears = 0, why = 0, caps = 0; const words = C(), shorts = C();
  for (const t of all.prompts) {
    const low = t.toLowerCase();
    please += (low.match(/\b(please|pls|plz)\b/g) || []).length;
    thanks += (low.match(/\b(thanks|thank you|thx|ty)\b/g) || []).length;
    swears += (low.match(/\b(f+u+c+k\w*|shit\w*|damn\w*|wtf|crap|bloody|ffs)\b/g) || []).length;
    why += (low.match(/\bwhy\b/g) || []).length;
    if (t.length > 12 && t === t.toUpperCase() && /[A-Z]/.test(t)) caps++;
    if (t.length <= 8 && !t.startsWith('/')) inc(shorts, low);
    for (const w of low.match(/[a-z][a-z']{2,}/g) || []) if (!STOP.has(w)) inc(words, w);
  }
  const ds = [...all.days.keys()].filter(d => all.days.get(d) > 0).sort();
  let best = 0, cur = 0, prev = null;
  for (const d of ds) { const t = new Date(d + 'T12:00'); cur = prev && Math.round((t - prev) / 864e5) === 1 ? cur + 1 : 1; best = Math.max(best, cur); prev = t; }
  const months = C(); for (const [d, v] of all.days) inc(months, d.slice(0, 7), v);
  const H = all.hours, hsum = H.reduce((a, b) => a + b, 0) || 1, argmax = a => a.indexOf(Math.max(...a));
  const totalPrompts = srcs.reduce((s, x) => s + x.prompts.length, 0) || 1;
  const by = srcs.map(S => ({ key: S.key, name: S.name, sessions: S.sessions, prompts: S.prompts.length, messages: S.messages, tokens: S.tokens, peak: argmax(S.hours), share: Math.round(100 * S.prompts.length / totalPrompts), shell: S.sh.total, limitPct: S.limitPct }))
    .sort((a, b) => b.prompts - a.prompts || b.sessions - a.sessions);
  return {
    mode: 'full', year, user: [...all.users][0] || os.userInfo().username, by,
    sessions: all.sessions, messages: all.messages, prompts: all.prompts.length,
    tool_calls: [...all.tools.values()].reduce((a, b) => a + b, 0),
    grand_tokens: all.tokens, output_tokens: all.out,
    active_days: ds.length, streak: best, busiest_day: top(all.days, 1)[0] || null,
    top_projects: top(all.projects, 6), n_projects: all.projects.size,
    top_tools: top(all.tools, 8), top_bash: top(all.shell, 6), top_exts: top(all.exts, 6), top_models: top(all.models, 5),
    top_agents: top(all.agents, 5), top_skills: top(all.skills, 5), top_words: top(words, 14), shorts: top(shorts, 3),
    agents_total: [...all.agents.values()].reduce((a, b) => a + b, 0),
    shell_total: all.sh.total, sed: all.sh.sed, sed_inplace: all.sh.sedi, awk: all.sh.awk,
    hours: H, months: [...months.entries()].sort(), peak_hour: argmax(H),
    night_pct: Math.round(100 * H.slice(0, 5).reduce((a, b) => a + b, 0) / hsum),
    morning_pct: Math.round(100 * H.slice(5, 12).reduce((a, b) => a + b, 0) / hsum),
    lines_written: all.lines, files_touched: all.files.size,
    please, thanks, swears, why, caps,
    longest_h: all.longest ? +(all.longest.active / 3600).toFixed(1) : 0, longest_proj: all.longest ? all.longest.proj : '',
    thinking_h: +(all.thinkMs / 36e5).toFixed(1),
  };
}

const SAMPLE = () => ({
  mode: 'sample', year: YEAR, user: 'sample',
  by: [{ key: 'claude', name: 'Claude Code', sessions: 318, prompts: 3120, messages: 84210, tokens: 18.4e9, peak: 1, share: 71, shell: 15200, limitPct: 0 },
    { key: 'cursor', name: 'Cursor', sessions: 140, prompts: 910, messages: 8800, tokens: 4.1e8, peak: 14, share: 21, shell: 1900, limitPct: 0 },
    { key: 'codex', name: 'Codex', sessions: 54, prompts: 360, messages: 1200, tokens: 9.9e7, peak: 11, share: 8, shell: 1300, limitPct: 96 }],
  sessions: 512, messages: 94210, prompts: 4390, tool_calls: 61230, grand_tokens: 18.9e9, output_tokens: 9.4e6, active_days: 201, streak: 23,
  busiest_day: [`${YEAR}-03-14`, 2210],
  top_projects: [['side-project-9', 2100], ['day-job-api', 1400], ['dotfiles', 600], ['portfolio-v7', 420], ['todo-app-FINAL', 150]], n_projects: 27,
  top_tools: [['Shell', 18400], ['Read', 12800], ['Edit', 11300], ['Search', 7100], ['Todo lists', 1900], ['Sub-agents', 820]],
  top_bash: [['git', 4100], ['sed', 2980], ['npm', 2300], ['grep', 1900], ['ls', 1700], ['python3', 900]],
  top_exts: [['.ts', 3100], ['.tsx', 1800], ['.md', 900], ['.json', 400]],
  top_models: [['claude-opus', 52000], ['claude-sonnet', 21000], ['cursor-auto', 5700], ['gpt-5-codex', 1700]],
  top_agents: [['general-purpose', 310], ['Explore', 210]], top_skills: [],
  top_words: [['fix', 820], ['test', 410], ['error', 388], ['again', 301], ['build', 260], ['works', 190], ['deploy', 150]],
  shorts: [['done?', 88], ['ok', 61], ['fix it', 40]], agents_total: 520,
  shell_total: 18400, sed: 2980, sed_inplace: 2210, awk: 140,
  hours: [310, 280, 190, 90, 30, 10, 12, 40, 90, 130, 160, 170, 150, 180, 200, 210, 230, 260, 240, 260, 300, 340, 380, 350],
  months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m, i) => [`${YEAR}-${String(m).padStart(2, '0')}`, [3200, 4100, 9800, 6100, 5200, 2100, 3900, 7200, 8800, 9900, 11200, 12700][i]]),
  peak_hour: 22, night_pct: 22, morning_pct: 9, lines_written: 182400, files_touched: 2900,
  please: 41, thanks: 57, swears: 133, why: 211, caps: 18, longest_h: 9.4, longest_proj: 'side-project-9', thinking_h: 31.2,
});

/* ───────────────────────── roast copy ───────────────────────── */
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = n => { n = +n || 0; const a = Math.abs(n); const t = (v, d) => v.toFixed(d).replace(/\.0$/, ''); if (a >= 1e9) return t(n / 1e9, 1) + 'B'; if (a >= 1e6) return t(n / 1e6, 1) + 'M'; if (a >= 1e4) return t(n / 1e3, a >= 1e5 ? 0 : 1) + 'K'; return Math.round(n).toLocaleString('en-US'); };
const hr = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const shortModel = m => m.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
const T = D => Object.fromEntries(D.top_tools);
const multi = D => D.by.length > 1;
const mainT = D => D.by[0];
const hasClaude = D => D.by.some(b => b.key === 'claude');

function persona(D) {
  const t = T(D), edits = t.Edit || 0, reads = (t.Read || 0) + (t.Search || 0), shell = t.Shell || 0;
  const catchN = D.shorts[0]?.[1] || 0;
  if (D.by.length >= 3 && D.by[1].share >= 12) return ['💞', 'The AI Polyamorist', `${D.by.map(b => b.name).join(', ')}. You have a type, and it is "whoever answers fastest".`];
  if (D.please + D.thanks > 300 && D.swears < 20) return ['😇', 'The Robot Whisperer', 'You thank an AI more than you thank your friends. When the machines rise, you are on the safe list.'];
  if (D.night_pct >= 15) return ['🦉', 'The 3 AM Goblin', 'Your best code happens after midnight. So do your worst decisions. Same thing, really.'];
  if ((D.agents_total || 0) > 150) return ['👔', 'Middle Manager of Robots', 'You stopped coding and started delegating. Promotion unlocked. Salary did not.'];
  if (catchN > 80) return ['⏲️', 'The Microwave Watcher', `You asked "${D.shorts[0][0]}" ${catchN} times. It's ready when it's ready.`];
  if (shell > (edits + reads) * 3) return ['⚡', 'The Terminal Gremlin', 'GUI? Never heard of her. You live in the shell and pay no rent.'];
  if (reads > edits * 1.5) return ['🔍', 'The Professional Overthinker', 'You read 40 files to change one line. Weirdly, it worked.'];
  if (edits > reads) return ['🚀', 'The Ship-It Maniac', 'Tests are a social construct. Prod is the real staging.'];
  return ['🧠', 'The Vibe Architect', 'Big plans, bigger prompts. The AI does the typing, you do the vibing.'];
}
const RANKS = [['Main character', 'gets your mornings, your nights and your secrets'], ['Side piece', 'for when the main one is rate-limited'], ['The ex you still text', 'you said it was over. It was not over.']];
function STATUS(D) {
  if (D.active_days > 150 || D.streak >= 20) return ['Codependent', `You and your AI spent ${D.active_days} days together this year. Your friends have stopped asking where you are.`];
  if (D.active_days > 60) return ['Exclusive', 'It is official. The AI has met your codebase. It did not like the codebase, but it stayed.'];
  if (D.active_days > 20) return ['Situationship', 'You show up, you ship, you vanish for two weeks. You never define it.'];
  return ['Talking stage', 'A few late-night chats. No commitment. Your AI is waiting for you to text back.'];
}
function AGE(D) {
  // only the human's own habits count here: shell commands (sed, grep…) are run by the AI agents, not by you
  let a = 30; const why = [];
  if (D.night_pct >= 15) { a -= 8; why.push('your 2 AM sessions'); }
  if (D.morning_pct > 35) { a += 7; why.push('your 7 AM stand-up energy'); }
  if (D.caps > 15) { a += 6; why.push('typing in ALL CAPS like an email from your uncle'); }
  if (D.why > 150) { a -= 5; why.push('asking "why" like a toddler'); }
  if (D.please + D.thanks > 80) { a += 5; why.push('saying please to software'); }
  if (D.swears > 50) { a -= 4; why.push('the swearing'); }
  if (/\.tsx|\.jsx/.test(D.top_exts[0]?.[0] || '')) { a -= 3; why.push('the React components'); }
  if ((D.agents_total || 0) > 150) { a += 6; why.push('delegating everything like a VP'); }
  if (D.by.length >= 3) { a -= 3; why.push('juggling three AIs like a teenager with group chats'); }
  a = Math.max(16, Math.min(74, a));
  return [a, `You code like a ${a}-year-old. Mostly because of ${why.slice(0, 2).join(' and ') || 'vibes'}.`];
}
function cheatLine(D) {
  if (!multi(D)) return `Only ${mainT(D).name}. Monogamous. Loyal. Honestly a little boring.`;
  const m = mainT(D), o = D.by.slice(1);
  if (!hasClaude(D)) return `No Claude Code on this laptop. Bold. Anyway, you cheated on ${m.name} with ${o.map(x => x.name).join(' and ')}.`;
  if (m.key === 'claude') return `You cheated on Claude with ${o.map(x => `${x.name} ${fmt(x.sessions)} times`).join(' and ')}. Claude saw the logs. Claude is fine. Claude is totally fine.`;
  return `Plot twist: ${m.name} is your main. Claude Code got ${D.by.find(b => b.key === 'claude')?.share ?? 0}% of your prompts. It is still writing you a letter.`;
}
function timeSplit(D) {
  if (!multi(D)) return '';
  return D.by.map(b => `${b.name.replace(' Code', '')} got your ${hr(b.peak)}`).join(', ') + '.';
}
const CMD_ROAST = {
  grep: 'grep at #1. Your AIs search your code like they are looking for their keys. Every. Single. Time.',
  rg: 'ripgrep at #1. Fast, modern, and still finding the same bug.',
  head: 'head at #1. Your AIs only ever read the first few lines of anything. Like you with terms of service.',
  tail: 'tail at #1. Your AIs read everything from the end. Spoilers first.',
  sed: "sed at #1. Billions of parameters, and they edit your code like it's 1974.",
  git: 'git at #1. Your AIs have more commits than you this year. Check the graph.',
  cat: 'cat at #1. They had a perfectly good Read tool. They chose cat. Chaos.',
  ls: 'ls at #1. Your AIs kept checking the folder like it might have changed. It had not.',
  npm: 'npm at #1. node_modules is now heavier than your conscience.', pnpm: 'pnpm at #1. Faster installs, same regrets.', yarn: 'yarn at #1. 2019 called.', bun: 'bun at #1. Living on the edge.',
  python3: 'python3 at #1. Every problem became a throwaway script in /tmp.', python: 'python at #1. Every problem became a throwaway script in /tmp.',
  node: 'node at #1. Your AIs wrote JavaScript to fix JavaScript.', find: 'find at #1. Your AIs got lost in your folders. A lot.',
  curl: 'curl at #1. Your AIs poked every API like a raccoon at a bin.', docker: 'docker at #1. It works on their container.',
};
function roasts(D) {
  const tt = D.top_tools.find(t => t[0] !== 'Shell'), tool = tt?.[0] || '', tn = tt?.[1] || 0;
  const novels = Math.max(1, Math.round(D.output_tokens / 120000));
  const catchW = D.shorts[0]?.[0] || 'ok', catchN = D.shorts[0]?.[1] || 0;
  const topP = D.top_projects[0], pPct = topP ? Math.round(100 * topP[1] / Math.max(1, D.top_projects.reduce((s, p) => s + p[1], 0))) : 0;
  const bestM = D.months.length ? D.months.reduce((a, b) => b[1] > a[1] ? b : a) : null;
  const ext = D.top_exts[0]?.[0] || '', cmd = D.top_bash[0]?.[0] || '', model = (D.top_models[0]?.[0] || '').toLowerCase();
  const codex = D.by.find(b => b.key === 'codex');
  return {
    intro: `I read ${fmt(D.messages + D.prompts)} messages between you and your AIs. I have notes. Some of them are personal.`,
    roster: cheatLine(D) + (codex?.limitPct >= 80 ? ` Also you hit ${codex.limitPct}% of your weekly Codex limit. Someone was desperate.` : ''),
    sessions: D.sessions > 300 ? 'More sessions than most people have therapy appointments. Honestly, the AI kind of was your therapist.' : D.sessions > 100 ? 'Your AI now knows your codebase better than your coworkers do. And it judges less.' : 'A casual relationship. Your AI barely knows your name.',
    tools: /playwright|browser|chrome|puppeteer/i.test(tool) ? `${fmt(tn)} browser clicks through ${tool.replace('MCP: ', '')}. Your AI browsed the web for you like an unpaid intern with no lunch break.` : tool.startsWith('MCP') ? `${fmt(tn)} ${tool.replace('MCP: ', '')} calls. You plugged your AI into everything. It is now a Swiss Army knife with a credit card bill.` : tool === 'Read' ? `Your AIs read your files ${fmt(tn)} times. They know all your TODOs. All of them.` : tool === 'Edit' ? `${fmt(tn)} edits. Your files have whiplash.` : tool === 'Web' ? `${fmt(tn)} web searches. Your AI googles more than you do now.` : tool === 'Search' ? `${fmt(tn)} searches through your code. Looking for the bug. Finding three more.` : tool === 'Sub-agents' ? `${fmt(tn)} sub-agents. Your AI started delegating too. It learned from you.` : tool === 'Todo lists' ? `${fmt(tn)} todo lists. Your AI plans more than you do. It also finishes them.` : `${fmt(tn)} ${tool} calls. Niche. Respect.`,
    shell: (CMD_ROAST[cmd] || (cmd ? `${cmd} at #1. Your AIs have strong opinions about your terminal.` : '')) + ' ' + (D.sed > 50 ? `Not you, them: your AIs ran sed ${fmt(D.sed)} times${D.sed_inplace ? `, ${fmt(D.sed_inplace)} of them -i with no backup` : ''}. Billions of parameters, and they edit your code like it's 1974. You just watched.` : `${fmt(D.shell_total)} commands while you watched. Your terminal has carpal tunnel.`),
    tokens: `Somewhere, a data center fan just sighed. That's about ${fmt(novels)} novels' worth of text written to you. You read maybe three paragraphs.`,
    clock: (D.night_pct >= 15 ? `${D.night_pct}% of your work happened between midnight and 5 AM. Your sleep schedule is in production and it is on fire.` : D.peak_hour >= 16 && D.peak_hour <= 19 ? `Peak hour ${hr(D.peak_hour)}. Classic "one quick fix before I log off." It was never quick.` : D.morning_pct > 35 ? 'Mostly before noon. Disgustingly productive. Please stop.' : `Peak hour ${hr(D.peak_hour)}. Peak "I'll just ask real quick" energy.`) + (multi(D) ? ' ' + timeSplit(D) : ''),
    year: `${D.streak} days in a row. Your AI did not get a single day off. HR has been notified.` + (bestM ? ` And ${MN[+bestM[0].slice(5) - 1]}? Deadline or breakup. No other explanation.` : ''),
    project: topP ? `${topP[0]} got ${pPct}% of your attention. The other projects saw that.` + (D.longest_h ? ` Longest session: ${D.longest_h} hours. That is not a session, that is a relationship.` : '') : 'You spread yourself across so many projects that none of them know you.',
    lines: `Your AIs wrote ${fmt(D.lines_written)} lines. You wrote "${catchW}". Teamwork. ` + (ext === '.ts' || ext === '.tsx' ? 'Mostly TypeScript: you like your errors early and your feelings typed.' : ext === '.py' ? 'Mostly Python: indentation is your love language.' : ext === '.md' ? 'So many markdown files. Documentation-driven procrastination.' : ''),
    words: (D.please + D.thanks > D.swears * 3 ? 'You say please to a robot. When the AI uprising comes, you will be spared.' : D.swears > D.please + D.thanks ? 'Your AI has seen language. It still shows up every morning. That is love.' : `${D.please} pleases, ${D.swears} swears. Polite, with a dark side.`) + (D.why > 50 ? ` You asked "why" ${D.why} times. Your AI is starting to ask itself the same thing.` : ''),
    catchphrase: /done|ready|status|finished/.test(catchW) ? `"${catchW}" ${catchN} times. It is not a microwave. Stop opening the door.` : /fix|again|wtf/.test(catchW) ? `"${catchW}" ${catchN} times. Short, emotional, deeply relatable.` : /thank|please|perfect/.test(catchW) ? `"${catchW}" ${catchN} times. Your AI blushed. Can AI blush? It did.` : `"${catchW}" ${catchN} times. Short. Mysterious. Slightly threatening.`,
    crew: (model.includes('opus') ? 'Opus for everything. Even for "yes". Bold financial strategy.' : model.includes('haiku') ? 'Mostly Haiku. Fast, cheap, and somehow fine. Like your deploys.' : model.includes('auto') ? 'Cursor on Auto. You let the app pick your AI. Like letting the waiter order for you.' : 'A balanced model diet. Your nutritionist would be proud.') + (D.agents_total > 50 ? ` You sent out ${fmt(D.agents_total)} sub-agents. You are not a developer anymore. You are a manager.` : ''),
    verdict: 'Would pair-program with you again. Reluctantly. Probably at 2 AM.',
    status: STATUS(D)[1],
    commit: `feat(${(topP?.[0] || 'everything').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 24)}): ship ${fmt(D.lines_written || D.messages)} ${D.lines_written ? 'lines' : 'msgs'}, ${D.sed ? `${fmt(D.sed)} seds, ` : ''}sleep 0x`,
    age: AGE(D)[1],
    persona_line: persona(D)[2],
  };
}

/* live roast from the user's own claude CLI */
let ai = null, aiState = 'off', aiChild = null;
function startAiRoast(D, P) {
  const facts = { year: D.year, tools_used: D.by.map(b => ({ tool: b.name, sessions: b.sessions, prompts: b.prompts, share_pct: b.share, peak_hour: b.peak, weekly_limit_max_pct: b.limitPct || undefined })), sessions: D.sessions, prompts_typed: D.prompts, tool_calls: D.tool_calls, tokens: D.grand_tokens, active_days: D.active_days, best_streak_days: D.streak, top_projects: D.top_projects.slice(0, 3), top_actions: D.top_tools.slice(0, 5), shell_commands_run_by_the_AI_agents_not_the_user: D.shell_total, top_shell_commands_run_by_AI: D.top_bash.slice(0, 6), sed_commands: D.sed, sed_in_place: D.sed_inplace, file_types: D.top_exts.slice(0, 4), models: D.top_models, subagents_sent: D.agents_total, peak_hour_24h: D.peak_hour, pct_after_midnight: D.night_pct, lines_written_by_ai: D.lines_written, please: D.please, thanks: D.thanks, swears: D.swears, times_asked_why: D.why, favourite_short_replies: D.shorts, top_words_in_prompts: D.top_words.slice(0, 10), longest_session_hours: D.longest_h, personality: P[1] };
  const prompt = `You are Claude, writing the copy for the user's "Vibe Wrapped" year in review (it covers every AI coding tool they used: Claude Code, Codex, Cursor), Spotify Wrapped style, as an affectionate ROAST in your own first-person voice. If they used other tools, be playfully jealous about it. Be sarcastic, witty and specific: use the real numbers and names below. Punch at habits, never at identity. No slurs, nothing about appearance, no profanity beyond "damn". Each line 1-2 short sentences, max 160 characters, plain text, no emoji, no hashtags.

Stats (JSON): ${JSON.stringify(facts)}

Reply with ONLY a JSON object (no code fence) with these string keys: intro, roster, sessions, status, tools, shell, tokens, clock, age, year, project, lines, words, catchphrase, crew, commit, persona_line, verdict. "roster" roasts which AI tools they used and how much (cheating jokes). "shell" roasts the AI agents (not the user) for the shell commands THEY ran, especially sed. Shell commands are run by the AIs, never blame the user for them. "status" roasts their relationship status with AI, which is "${STATUS(D)[0]}". "age" explains why they code like a ${AGE(D)[0]}-year-old (keep that number). "commit" is their year as ONE conventional-commit message, max 72 chars. "persona_line" says why they are "${P[1]}". "verdict" is a one-line final judgement.`;
  aiState = 'writing';
  try { const env = { ...process.env }; delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT; aiChild = spawn('claude', ['-p', prompt], { stdio: ['ignore', 'pipe', 'ignore'], env }); } catch { aiState = 'failed'; return; }
  let outp = '';
  const timer = setTimeout(() => { aiChild?.kill(); aiState = 'failed'; }, 150000);
  aiChild.on('error', () => { clearTimeout(timer); aiState = 'failed'; });
  aiChild.stdout.on('data', d => outp += d);
  aiChild.on('close', () => {
    clearTimeout(timer); aiChild = null;
    try { const j = JSON.parse(outp.slice(outp.indexOf('{'), outp.lastIndexOf('}') + 1)); if (j && typeof j === 'object') { ai = j; aiState = 'live'; return; } } catch {}
    if (aiState === 'writing') aiState = 'failed';
  });
}

/* ───────────────────────── terminal toolkit ───────────────────────── */
const ESC = '\x1b[';
const out = s => process.stdout.write(s);
const TRUECOLOR = /truecolor|24bit/i.test(process.env.COLORTERM || '') || /iTerm|vscode|WezTerm|ghostty|Hyper|WarpTerminal|tabby|rio/i.test(process.env.TERM_PROGRAM || '') || !!process.env.KITTY_WINDOW_ID || !!process.env.WT_SESSION;
const to256 = (r, g, b) => {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 12) { const v = (r + g + b) / 3; return v < 8 ? 16 : v > 238 ? 231 : 232 + Math.round((v - 8) / 247 * 23); }
  const c = v => v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40);
  return 16 + 36 * c(r) + 6 * c(g) + c(b);
};
const rgb = (r, g, b) => TRUECOLOR ? `${ESC}38;2;${r};${g};${b}m` : `${ESC}38;5;${to256(r, g, b)}m`;
const K = { or: rgb(217, 119, 87), pk: rgb(245, 160, 130), dim: rgb(125, 122, 118), mute: rgb(175, 170, 165), wh: rgb(242, 238, 230), gr: rgb(130, 205, 130), rd: rgb(235, 95, 95), yl: rgb(242, 200, 105), pu: rgb(170, 140, 235), bl: rgb(110, 170, 240), bd: ESC + '1m', r: ESC + '0m' };
const TOOLC = { claude: K.or, codex: K.bl, cursor: K.pu };
const W = () => process.stdout.columns || 100, H = () => process.stdout.rows || 32;
const at = (y, x) => `${ESC}${y};${x}H`;
const vis = s => [...s.replace(/\x1b\[[0-9;]*m/g, '')].length;
const trunc = (s, n) => (s = String(s), [...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rand(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };

let fast = false; const pend = new Set();
const sleep = ms => fast || ms <= 0 ? Promise.resolve() : new Promise(r => { const o = () => { clearTimeout(t); pend.delete(o); r(); }; const t = setTimeout(o, ms); pend.add(o); });
function skip() { fast = true; for (const o of [...pend]) o(); }
let waiter = null, resized = false, curSlide = [0, 1];
const RESIZE = '\u0000resize';
const key = (autoAnswer, autoMs = 2600) => new Promise(r => { waiter = r; if (AUTO) setTimeout(() => { if (waiter === r) { waiter = null; r(autoAnswer); } }, autoMs); });

let M = 4, Y = 4;
const put = (s = '') => { out(at(Y, M) + s + K.r + `${ESC}K`); Y++; };
const gap = (n = 1) => { Y += n; };
function wrapText(s, w) { const L = []; let line = ''; for (const word of String(s).split(/\s+/)) { if (!word) continue; if ((line ? line + ' ' + word : word).length > w) { if (line) L.push(line); line = word; } else line = line ? line + ' ' + word : word; } if (line) L.push(line); return L; }
async function typeAt(s, color = K.wh, speed = 16) { out(at(Y, M) + color); for (const ch of s) { out(ch); await sleep(speed); } out(K.r); Y++; }
async function say(s, speed = 13) {
  const L = wrapText(s, Math.min(70, W() - M - 4));
  for (let i = 0; i < L.length; i++) { out(at(Y, M) + (i ? '  ' : K.or + '⏺ ') + K.wh); for (const ch of L[i]) { out(ch); await sleep(speed); } out(K.r); Y++; }
}
const label = s => put(K.mute + s);

const FONT = {
  '0': ['███', '█ █', '█ █', '█ █', '███'], '1': ['██ ', ' █ ', ' █ ', ' █ ', '███'], '2': ['███', '  █', '███', '█  ', '███'], '3': ['███', '  █', '███', '  █', '███'],
  '4': ['█ █', '█ █', '███', '  █', '  █'], '5': ['███', '█  ', '███', '  █', '███'], '6': ['███', '█  ', '███', '█ █', '███'], '7': ['███', '  █', '  █', '  █', '  █'],
  '8': ['███', '█ █', '███', '█ █', '███'], '9': ['███', '█ █', '███', '  █', '███'], '.': [' ', ' ', ' ', ' ', '█'], ',': [' ', ' ', ' ', '█', '█'],
  'K': ['█ █', '██ ', '█  ', '██ ', '█ █'], 'M': ['█   █', '██ ██', '█ █ █', '█   █', '█   █'], 'B': ['██ ', '█ █', '██ ', '█ █', '██ '],
  'A': ['███', '█ █', '███', '█ █', '█ █'], 'P': ['███', '█ █', '███', '█  ', '█  '], 'X': ['   ', '█ █', ' █ ', '█ █', '   '], '%': ['█ █', '  █', ' █ ', '█  ', '█ █'],
  'S': ['███', '█  ', '███', '  █', '███'], 'E': ['███', '█  ', '██ ', '█  ', '███'], 'D': ['██ ', '█ █', '█ █', '█ █', '██ '],
  '-': ['   ', '   ', '███', '   ', '   '], ' ': [' ', ' ', ' ', ' ', ' '],
};
const GRAD = [[255, 196, 150], [248, 166, 120], [236, 140, 100], [222, 118, 84], [200, 96, 70]];
function bigLines(s) { const rows = ['', '', '', '', '']; for (const ch of String(s).toUpperCase()) { const g = FONT[ch] || FONT[' ']; for (let r = 0; r < 5; r++) rows[r] += g[r].replace(/█/g, '██').replace(/ /g, '  ') + '  '; } return rows; }
async function big(value, f = fmt, dur = 1000) {
  const y0 = Y, steps = typeof value === 'number' && !fast ? 30 : 1; let prevW = 0;
  for (let i = 1; i <= steps; i++) {
    const e = 1 - Math.pow(1 - i / steps, 3);
    const L = bigLines(typeof value === 'number' ? f(i === steps ? value : value * e) : value);
    const w = Math.max(prevW, L[0].length); prevW = L[0].length;
    L.forEach((l, r) => out(at(y0 + r, M) + rgb(...GRAD[r]) + l.padEnd(w)));
    await sleep(dur / steps);
  }
  out(K.r); Y = y0 + 6;
}
async function hbars(items, { color = K.or, colors, fv = fmt, lw } = {}) {
  if (!items.length) return;
  lw = lw || Math.min(20, Math.max(...items.map(i => [...String(i[0])].length)));
  const bw = Math.max(10, Math.min(36, W() - M - lw - 14)), max = Math.max(...items.map(i => i[1]), 1), y0 = Y, steps = fast ? 1 : 16;
  for (let s = 1; s <= steps; s++) {
    const t = 1 - Math.pow(1 - s / steps, 2);
    items.forEach(([k, v], i) => {
      const len = v / max * bw * t, full = Math.floor(len), part = ' ▏▎▍▌▋▊▉'[Math.floor((len - full) * 8)];
      out(at(y0 + i, M) + K.wh + trunc(k, lw).padEnd(lw) + ' ' + (colors ? colors[i] : i ? color : K.pk) + '█'.repeat(full) + (full < bw ? part : '') + K.dim + ' ' + fv(s === steps ? v : v * t) + K.r + `${ESC}K`);
    });
    await sleep(35);
  }
  Y = y0 + items.length;
}
async function vchart(vals, labels, { height = 7, colW = 3, colorOf = () => K.or } = {}) {
  const max = Math.max(...vals, 1), y0 = Y, steps = fast ? 1 : 18;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    for (let row = 0; row < height; row++) {
      let line = '';
      vals.forEach((v, i) => { const lvl = v / max * height * t - (height - 1 - row); const ch = lvl >= 1 ? '█' : lvl > 0 ? '▁▂▃▄▅▆▇'[Math.min(6, Math.floor(lvl * 7))] : ' '; line += colorOf(i) + ch.repeat(colW - 1) + ' '; });
      out(at(y0 + row, M) + line + K.r);
    }
    await sleep(30);
  }
  let lab = ''; labels.forEach((l, i) => { if (l) lab = lab.padEnd(i * colW) + l; });
  out(at(y0 + height, M) + K.dim + lab + K.r);
  Y = y0 + height + 1;
}
async function quiz(q, opts, correct) {
  put(K.bd + K.wh + q); gap();
  const y0 = Y;
  const draw = sel => opts.forEach((o, i) => {
    let mark = K.dim + '  ', col = K.wh;
    if (sel != null) { if (i === correct) { mark = K.gr + '✓ '; col = K.gr; } else if (i === sel) { mark = K.rd + '✗ '; col = K.rd; } else col = K.dim; }
    out(at(y0 + i, M) + `${ESC}K` + mark + col + `${i + 1}. ${o}` + K.r);
  });
  draw(null); Y = y0 + opts.length + 1;
  out(at(Y, M) + K.dim + `❯ press 1-${opts.length}` + K.r);
  fast = false;
  let k; do { k = await key(String(rand(1, opts.length)), 2200); if (k === RESIZE) { resized = false; chrome(...curSlide); return quiz(q, opts, correct); } } while (!(+k >= 1 && +k <= opts.length));
  out(at(Y, M) + `${ESC}K`);
  draw(+k - 1);
  return +k - 1 === correct;
}
async function rain(word, ms = 1500, chars) {
  if (fast) return;
  const end = Date.now() + ms;
  while (Date.now() < end && !fast) {
    const s = chars ? chars[rand(0, chars.length - 1)] : word;
    const x = rand(2, Math.max(2, W() - vis(s) - 1)), y = rand(3, H() - 2);
    const c = [K.or, K.pk, K.dim, K.yl, K.mute, K.pu, K.bl][rand(0, chars ? 6 : 2)];
    out(at(y, x) + c + s + K.r);
    await sleep(chars ? 8 : 22);
  }
}
function clearBody() { for (let y = 3; y < H(); y++) out(at(y, 1) + `${ESC}2K`); }
const topY = (h = 24) => Math.max(4, Math.floor((H() - h) / 2) + 2);

/* ───────────────────────── the show ───────────────────────── */
let D, P, BASE;
const R = k => (ai && typeof ai[k] === 'string' && ai[k].trim()) ? ai[k].trim() : BASE[k];
const aiLabel = () => ({ off: '', writing: '✻ claude is writing your roast…', live: '✻ roast by your claude', failed: 'built-in roast' })[aiState];
const catchW = () => D.shorts[0]?.[0] || 'ok', catchN = () => D.shorts[0]?.[1] || 0;
const toolNames = () => D.by.map(b => b.name).join(' + ');

function chrome(i, n) {
  out(`${ESC}2J`);
  const w = W();
  out(at(1, 2) + K.or + '✻ ' + K.bd + K.wh + 'vibe-wrapped' + K.r + K.dim + ` ${YEAR} · ${toolNames()}` + (D.mode === 'sample' ? K.yl + '  SAMPLE DATA' : '') + K.r);
  const right = `${aiLabel()}   ${i + 1}/${n}`; out(at(1, Math.max(2, w - vis(right))) + K.dim + right + K.r);
  const segW = Math.max(1, Math.floor((w - 2 - (n - 1)) / n)); let bar = '';
  for (let k = 0; k < n; k++) bar += (k < i ? K.or : k === i ? K.pk : K.dim) + (k <= i ? '━' : '─').repeat(segW) + ' ';
  out(at(2, 2) + bar + K.r);
  out(at(H(), 2) + K.dim + (AUTO ? 'auto-play · q quit' : '⏎ / → next   ← back   1-4 answer   q quit') + K.r);
  M = Math.max(3, Math.floor((w - 76) / 2));
  Y = topY();
}

const SLIDES = [
  { run: async () => { // intro
    put(K.dim + '╭' + '─'.repeat(50) + '╮');
    const t1 = `Welcome to Vibe Wrapped ${YEAR}!`;
    put(K.dim + '│ ' + K.or + '✻ ' + K.wh + t1 + ' '.repeat(Math.max(0, 46 - t1.length)) + K.dim + '│');
    const t2 = `found: ${D.by.map(b => b.name).join(', ')}`;
    put(K.dim + '│   ' + trunc(t2, 46).padEnd(47) + '│');
    put(K.dim + '╰' + '─'.repeat(50) + '╯');
    gap(); out(at(Y, M) + K.wh + '> '); await sleep(300);
    for (const ch of '/wrapped') { out(K.wh + ch); await sleep(90); } Y++; gap();
    await big(String(YEAR), x => x, 0);
    await say(R('intro'));
  } },
  { run: async () => { // roster: who else you've been seeing
    if (multi(D)) { await typeAt('⚠  Wait. We found other AIs on this laptop.', K.bd + K.yl, 28); gap(); }
    else label('Your AI roster');
    gap();
    await hbars(D.by.map(b => [b.name, b.prompts]), { colors: D.by.map(b => TOOLC[b.key] || K.or), fv: v => `${fmt(v)} prompts` , lw: 12 }); gap();
    D.by.forEach((b, i) => put(K.wh + b.name.padEnd(12) + ' ' + (TOOLC[b.key] || K.or) + K.bd + (multi(D) ? RANKS[Math.min(i, 2)][0] : 'The one and only') + K.r + K.dim + `  ${b.share}% · ${fmt(b.sessions)} sessions`));
    gap(); await say(R('roster'));
  } },
  { run: async () => { // sessions
    label(multi(D) ? 'Sessions, across every AI you talked to' : 'You opened your AI'); gap();
    await big(D.sessions); label('sessions');
    put(K.dim + `${fmt(D.prompts)} prompts typed by you · ${fmt(D.tool_calls)} tool calls · ${D.active_days} active days`); gap();
    await say(R('sessions'));
  } },
  { run: async () => { // relationship status
    label('Relationship status with AI:'); gap();
    await typeAt('❤ ' + STATUS(D)[0].toUpperCase().split('').join(' '), K.bd + K.or, 70); gap();
    put(K.dim + `${D.active_days} days together · longest streak ${D.streak} days`); gap();
    await say(R('status'));
  } },
  { run: async () => { // toolbox (everything except the shell, which is #1 for everybody)
    const nonShell = D.top_tools.filter(t => t[0] !== 'Shell').slice(0, 6);
    label('Shell aside, here is what your AIs did all year'); gap();
    await hbars(nonShell); gap();
    await say(R('tools'));
  } },
  { when: () => D.shell_total > 0, run: async () => { // command quiz + sed
    const cmds = D.top_bash.slice(0, 4);
    if (cmds.length >= 2) {
      const right = cmds[0][0], opts = shuffle(cmds.map(c => c[0]));
      const ok = await quiz('Pop quiz. Which command did your AIs run the most in your terminal?', opts, opts.indexOf(right));
      put((ok ? K.gr + 'Correct. You have been watching them closely.' : K.rd + 'Wrong. You never actually read what they run, do you.') + K.r);
      put(K.wh + `#1: ${K.bd}${right}${K.r}${K.wh} — ${fmt(cmds[0][1])} times` + K.dim + '   then ' + cmds.slice(1).map(c => `${c[0]} ${fmt(c[1])}`).join(' · ')); gap();
    } else { label('Commands your AIs ran in your terminal'); gap(); }
    if (D.sed) { label('times your AIs reached for sed (not you. relax.):'); await big(D.sed, n => fmt(n) + ' SED', 900); }
    put(K.dim + `${fmt(D.shell_total)} commands total` + (D.sed ? ` · ${fmt(D.sed_inplace)} sed -i (in-place, no undo)` : '') + (D.awk ? ` · ${fmt(D.awk)} awk` : '')); gap();
    await say(R('shell'));
  } },
  { run: async () => { // tokens
    label('Tokens burned this year'); gap();
    await big(D.grand_tokens, fmt, 1400);
    put(K.dim + `≈ ${fmt(Math.max(1, Math.round(D.output_tokens / 120000)))} novels written to you` + (multi(D) ? ' · ' + D.by.map(b => `${b.name.replace(' Code', '')} ${fmt(b.tokens)}`).join(' · ') : ''));
    gap(); await say(R('tokens'));
  } },
  { run: async () => { // clock
    label('When you summon your AIs (24h)'); gap();
    const cw = W() - M * 2 >= 74 ? 3 : 2;
    await vchart(D.hours, D.hours.map((_, i) => i % 6 === 0 ? String(i).padStart(2, '0') : ''), { colW: cw, colorOf: i => i === D.peak_hour ? K.yl : i < 5 ? K.pu : K.or });
    put(K.wh + `peak: ${K.bd}${hr(D.peak_hour)}${K.r}${K.dim}   ·   ${D.night_pct}% after midnight   ·   ${D.morning_pct}% before noon`);
    if (multi(D)) put(D.by.map(b => (TOOLC[b.key] || K.or) + b.name.replace(' Code', '') + K.dim + ' peaks ' + K.wh + hr(b.peak)).join(K.dim + '  ·  '));
    gap(); await say(R('clock'));
  } },
  { run: async () => { // coding age
    label('Calculating your coding age from your habits'); gap();
    const y0 = Y, age = AGE(D)[0];
    if (!fast) for (let i = 0; i < 18 && !fast; i++) { Y = y0; await big(String(rand(16, 74)), x => x, 0); await sleep(50 + i * 9); }
    Y = y0; await big(String(age), x => x, 0); label('years old (spiritually)'); gap();
    await say(R('age'));
  } },
  { run: async () => { // year
    label(`${YEAR}, month by month`); gap();
    const arr = new Array(12).fill(0); for (const [m, v] of D.months) if (m.startsWith(String(YEAR))) arr[+m.slice(5) - 1] = v;
    const best = arr.indexOf(Math.max(...arr));
    await vchart(arr, MN, { height: 6, colW: 5, colorOf: i => i === best ? K.yl : K.or });
    const bd = D.busiest_day ? `${MN[+D.busiest_day[0].slice(5, 7) - 1]} ${+D.busiest_day[0].slice(8)}` : '—';
    put(K.wh + `🔥 ${K.bd}${D.streak}-day streak${K.r}${K.dim}  ·  ${D.active_days} active days  ·  busiest: ${bd}`); gap();
    await say(R('year'));
  } },
  { when: () => D.top_projects.length > 0, run: async () => { // projects
    if (D.top_projects.length >= 3) {
      const right = D.top_projects[0][0], opts = shuffle(D.top_projects.slice(0, 3).map(p => p[0]));
      const ok = await quiz('Which project got most of your attention?', opts, opts.indexOf(right));
      put((ok ? K.gr + 'Obviously.' : K.rd + 'Nope. The favourite child knows who it is.') + K.r); gap();
    } else { label('Where your attention went'); gap(); }
    await hbars(D.top_projects.slice(0, 5)); gap();
    await say(R('project'));
  } },
  { when: () => D.lines_written > 0, run: async () => { // lines
    label('Lines of code your AIs wrote for you'); gap();
    await big(D.lines_written, fmt, 1200);
    put(K.dim + `across ${fmt(D.files_touched)} files · ${D.n_projects} projects`); gap();
    if (D.top_exts.length) { await hbars(D.top_exts.slice(0, 4), { lw: 8 }); gap(); }
    await say(R('lines'));
  } },
  { when: () => D.prompts > 0, run: async () => { // words
    label('Your bedside manner'); gap();
    const row = (a, n, c) => put(K.mute + a.padEnd(12) + c + K.bd + fmt(n));
    row('please', D.please, K.gr); await sleep(150); row('thank you', D.thanks, K.gr); await sleep(150);
    row('swears', D.swears, K.rd); await sleep(150); row('"why"', D.why, K.yl); await sleep(150); row('ALL CAPS', D.caps, K.rd);
    gap(); put(K.dim + 'most used words: ' + K.wh + D.top_words.slice(0, 8).map(w => w[0]).join(K.dim + ' · ' + K.wh)); gap();
    await say(R('words'));
  } },
  { when: () => D.shorts.length > 0, run: async () => { // catchphrase
    await rain(catchW(), 1600); clearBody(); Y = topY();
    label('Your catchphrase:'); gap();
    await typeAt(`"${catchW()}"`, K.bd + K.or, 90); gap();
    await big(catchN(), n => 'X' + fmt(n), 900);
    if (D.shorts[1]) put(K.dim + 'runners-up: ' + D.shorts.slice(1).map(s => `"${s[0]}" ×${s[1]}`).join('  ')); gap();
    await say(R('catchphrase'));
  } },
  { when: () => D.top_models.length > 0, run: async () => { // crew
    label('Your crew of models'); gap();
    await hbars(D.top_models.map(([m, v]) => [shortModel(m), v]), { color: K.pu }); gap();
    if (D.agents_total) put(K.wh + `sub-agents deployed: ${K.bd}${fmt(D.agents_total)}${K.r}${K.dim}  (${D.top_agents.slice(0, 3).map(a => a[0]).join(', ')})`);
    gap(); await say(R('crew'));
  } },
  { run: async () => { // commit
    label('Your year, as a commit'); gap();
    const hex = n => [...Array(n)].map(() => '0123456789abcdef'[rand(0, 15)]).join('');
    await typeAt(`$ git log -1 --stat`, K.wh, 25); gap();
    put(K.yl + `commit ${hex(40)} ` + K.or + `(HEAD -> ${YEAR}, origin/regret)`);
    put(K.wh + `Author: ${D.user} <you@localhost>`);
    for (const b of D.by) put(K.wh + `Co-Authored-By: ${b.name} (did most of it)`);
    put(K.wh + `Date:   Thu Dec 31 23:59:59 ${YEAR}`); gap();
    await typeAt('    ' + trunc(R('commit'), 72), K.bd + K.wh, 22); gap();
    put(K.dim + ` ${fmt(D.files_touched)} files changed, ${K.gr}${fmt(D.lines_written)} insertions(+)${K.dim}, ${K.rd}0 hours of sleep(-)`);
  } },
  { run: async () => { // drumroll + persona
    await typeAt('$ claude compile --personality', K.wh, 30); gap();
    const log = [
      ['linting your habits', K.yl + `${fmt(D.swears + D.why + D.caps)} warnings`],
      ['type-checking your sleep schedule', D.night_pct >= 10 ? K.rd + "error TS2345: 'Night' is not assignable to 'Day'" : K.gr + '0 errors (suspicious)'],
      ['resolving dependencies', K.rd + `${D.by.map(b => b.key).join('@latest, ')}@latest (${D.by.length} critical)`],
      ["auditing your AI's sed habit", K.yl + `${fmt(D.sed)} found, 0 backups (not your fault)`],
      ['bundling personality', K.gr + 'done'],
    ];
    const sp = '·✢✳✶✻✽';
    for (const [a, b] of log) {
      out(at(Y, M) + K.dim + '  ⎿ ' + K.wh + a + '… ');
      for (let i = 0; i < 8 && !fast; i++) { out(at(Y, M + 4 + a.length + 2) + K.or + sp[i % sp.length]); await sleep(70); }
      out(at(Y, M + 4 + a.length + 2) + b + K.r); Y++;
    }
    await sleep(500);
    await rain('', 1300, ['✻', '*', '+', '·', '✦', '✶', '•']);
    clearBody(); Y = topY(20);
    label('You are…'); gap();
    await typeAt(`${P[0]}  ${P[1].toUpperCase()}`, K.bd + K.or, 60); gap();
    await say(R('persona_line'));
  } },
  { run: async () => { // card
    Y = topY(26);
    for (const l of card(true)) { out(at(Y, M) + l + K.r); Y++; await sleep(50); }
    gap();
    put(K.or + K.bd + 'S' + K.r + K.wh + '  make my video + share on X' + K.dim + '      ⏎  finish');
    put(K.dim + '⭐ ' + REPO.replace('https://', ''));
  } },
];

function card(color) {
  const c = (k, s) => color ? k + s + K.r : s, w = 56;
  const tP = D.top_projects[0]?.[0] || '—', tT = D.top_tools[0]?.[0] || '—';
  const two = (a, b, x, y) => ' ' + c(K.mute, a.padEnd(12)) + c(K.wh + K.bd, trunc(b, 14).padEnd(15)) + c(K.mute, x.padEnd(12)) + c(K.wh + K.bd, trunc(y, 14).padEnd(15));
  const one = (a, b) => ' ' + c(K.mute, a.padEnd(12)) + c(K.wh + K.bd, trunc(b, w - 14).padEnd(w - 13));
  const head = ` ✻ VIBE WRAPPED ${YEAR}`, who = `@${D.user} `;
  const body = [
    c(K.or, head) + ' '.repeat(Math.max(1, w - head.length - who.length)) + c(K.dim, who),
    c(K.dim, ' ' + '─'.repeat(w - 2) + ' '),
    one('AI ROSTER', D.by.map(b => `${b.name.replace(' Code', '')} ${b.share}%`).join(' · ')),
    two('SESSIONS', fmt(D.sessions), 'TOKENS', fmt(D.grand_tokens)),
    two('PROMPTS', fmt(D.prompts), 'SHELL CMDS', fmt(D.shell_total)),
    two('SED', fmt(D.sed), 'STREAK', `${D.streak} days`),
    two('TOP COMMAND', D.top_bash[0]?.[0] || '—', 'PEAK HOUR', hr(D.peak_hour)),
    two('CODING AGE', String(AGE(D)[0]), 'STATUS', STATUS(D)[0]),
    one('TOP PROJECT', tP),
    one('CATCHPHRASE', `"${catchW()}" ×${catchN()}`),
    c(K.dim, ' ' + '─'.repeat(w - 2) + ' '),
    ' ' + c(K.or + K.bd, P[1].toUpperCase().padEnd(w - 1)),
    ...wrapText(R('verdict'), w - 2).map(l => ' ' + c(K.wh, l.padEnd(w - 1))),
  ];
  return [c(K.or, '╭' + '─'.repeat(w) + '╮'), ...body.map(l => c(K.or, '│') + l + ' '.repeat(Math.max(0, w - vis(l))) + c(K.or, '│')), c(K.or, '╰' + '─'.repeat(w) + '╯')];
}

// only summary numbers go into the share link, and they live after "#", which browsers never send to a server.
function shareUrl() {
  const p = {
    v: 1, y: YEAR, by: D.by.map(b => [b.key, b.name, b.prompts, b.sessions, b.share, b.peak]),
    s: D.sessions, p: D.prompts, tk: D.grand_tokens, tc: D.tool_calls, sh: D.shell_total, sed: D.sed, sedi: D.sed_inplace,
    st: D.streak, ad: D.active_days, ph: D.peak_hour, np: D.night_pct,
    h: (() => { const m = Math.max(...D.hours, 1); return D.hours.map(v => Math.round(99 * v / m)); })(),
    cw: catchW(), cn: catchN(), tt: D.top_bash[0]?.[0] || '', ln: D.lines_written, cmd: D.top_bash.slice(0, 4),
    per: [P[0], P[1], R('persona_line')], stat: STATUS(D)[0], age: AGE(D)[0], ver: R('verdict'), ro: R('roster'), sr: R('shell'),
    pl: D.please, sw: D.swears, why: D.why, sample: D.mode === 'sample' ? 1 : 0,
  };
  return `${SITE_URL}/s#${Buffer.from(JSON.stringify(p)).toString('base64url')}`;
}
function openUrl(u) {
  const [cmd, a] = process.platform === 'darwin' ? ['open', [u]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : ['xdg-open', [u]];
  try { spawn(cmd, a, { stdio: 'ignore', detached: true }).unref(); return true; } catch { return false; }
}

/* ───────────────────────── lifecycle ───────────────────────── */
let alt = false;
function enter() { alt = true; out(`${ESC}?1049h${ESC}?25l`); }
function leave() { if (!alt) return; alt = false; out(`${ESC}0m${ESC}2J${ESC}?25h${ESC}?1049l`); try { process.stdin.setRawMode?.(false); } catch {} }
function quit(code = 0) { aiChild?.kill(); leave(); process.exit(code); }
process.on('SIGINT', () => quit(130));
process.on('uncaughtException', e => { leave(); console.error(e); process.exit(1); });

async function loading() {
  const sp = '·✢✳✶✻✽✻✶✳✢'; let f = 0, p = 0, phase = '', found = [];
  const verbs = { 'Claude Code': ['Reading your Claude logs', 'Counting your "done?"s', 'Judging'], Codex: ['Snooping on Codex', 'Checking your weekly limit', 'Gossiping'], Cursor: ["Reading Cursor's diary", 'Counting accepted diffs', 'Overthinking'] };
  const draw = () => {
    const y = Math.floor(H() / 2) - 3, x = Math.max(3, Math.floor((W() - 60) / 2));
    const vs = verbs[phase] || ['Reading']; const v = vs[Math.floor(f / 20) % vs.length];
    out(at(y, x) + K.or + sp[f % sp.length] + ' ' + K.wh + v + '…' + `${ESC}K` + K.dim + '  (q to bail)' + K.r);
    const bw = 40, n = Math.round(Math.min(1, p) * bw);
    out(at(y + 2, x) + K.or + '█'.repeat(n) + K.dim + '░'.repeat(bw - n) + K.wh + ` ${Math.floor(Math.min(1, p) * 100)}%` + K.r + `${ESC}K`);
    out(at(y + 3, x) + K.dim + `scanning: ${phase}` + `${ESC}K` + K.r);
    out(at(y + 5, x) + K.gr + found.map(s => `✓ ${s}`).join('   ') + K.r + `${ESC}K`);
    f++;
  };
  const iv = setInterval(draw, 80);
  const srcs = [];
  try {
    for (const [name, fn] of [['Claude Code', readClaude], ['Codex', readCodex], ['Cursor', readCursor]]) {
      phase = name; p = 0;
      let s = null; try { s = await fn(YEAR, x => { p = x; }); } catch {}
      if (s) { srcs.push(s); found.push(`${name} (${fmt(s.sessions)})`); }
    }
  } finally { clearInterval(iv); }
  return srcs.length ? merge(srcs, YEAR) : null;
}

async function askAi() {
  out(`${ESC}2J`); const x = Math.max(3, Math.floor((W() - 72) / 2)); let y = Math.max(3, Math.floor(H() / 2) - 5);
  const p = s => { out(at(y++, x) + s + K.r); };
  p(K.or + '⏺ ' + K.wh + `Found ${toolNames()}. Want ` + K.bd + 'your own Claude' + K.r + K.wh + ' to write the roast live?');
  p(K.dim + '  It runs `claude -p` on your account and sends it only the summary numbers.'); y++;
  p(K.wh + '  1. Yes, roast me properly'); p(K.wh + '  2. No, use the built-in jokes'); y++;
  p(K.dim + '  ❯ press 1 or 2');
  let k; do { k = await key('2', 1500); if (k === RESIZE) { resized = false; return askAi(); } } while (k !== '1' && k !== '2');
  return k === '1';
}
const which = cmd => (process.env.PATH || '').split(path.delimiter).some(d => { try { fs.accessSync(path.join(d, cmd)); return true; } catch { return false; } });

async function main() {
  if (flag('--json') || flag('--link')) {
    if (flag('--sample')) D = SAMPLE(); else { const srcs = []; for (const fn of [readClaude, readCodex, readCursor]) { try { const s = await fn(YEAR, () => {}); if (s) srcs.push(s); } catch {} } D = merge(srcs, YEAR); }
    if (flag('--link')) { P = persona(D); BASE = roasts(D); console.log(shareUrl()); } else console.log(JSON.stringify(D, null, 2));
    return;
  }
  if (!process.stdout.isTTY) { console.error('vibe-wrapped needs a real terminal. Try --json.'); process.exit(1); }
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', b => {
    const k = b.toString();
    if (k === 'q' || k === '\x03' || k === '\x1b') return quit(0);
    if (waiter) { const w = waiter; waiter = null; w(k); } else skip();
  });
  process.stdout.on('resize', () => {
    out(`${ESC}2J`); resized = true;
    if (waiter) { const w = waiter; waiter = null; w(RESIZE); } else skip();
  });
  enter();
  if (flag('--sample')) D = SAMPLE();
  else {
    D = await loading();
    if (!D || (!D.sessions && !D.prompts)) { leave(); console.error(`No Claude Code, Codex or Cursor activity found for ${YEAR} on this machine. Try --year ${YEAR - 1} or --sample.`); process.exit(1); }
  }
  P = persona(D); BASE = roasts(D);
  if (!flag('--no-ai') && D.mode !== 'sample' && which('claude') && await askAi()) startAiRoast(D, P);

  const slides = SLIDES.filter(s => !s.when || s.when());
  let i = 0, share = false;
  while (i < slides.length) {
    curSlide = [i, slides.length];
    fast = false; resized = false; chrome(i, slides.length);
    await slides[i].run();
    const last = i === slides.length - 1;
    let k;
    for (;;) {
      while (resized) { resized = false; fast = true; chrome(i, slides.length); await slides[i].run(); }
      fast = false;
      k = await key('\r', last ? 4000 : 3200);
      if (k !== RESIZE) break;
    }
    if (k === '\x1b[D' || k === 'h' || k === '\x7f') i = Math.max(0, i - 1);
    else if (last && (k === 's' || k === 'S')) { share = true; i++; }
    else i++;
  }
  aiChild?.kill(); leave();
  const file = path.join(HOME, `vibe-wrapped-${YEAR}.txt`);
  try { fs.writeFileSync(file, card(false).join('\n') + '\n'); } catch {}
  console.log('\n' + card(true).join('\n') + '\n');
  const url = shareUrl();
  console.log(K.dim + `  card saved → ${file.replace(HOME, '~')}` + K.r);
  const link = (u, t) => `\x1b]8;;${u}\x1b\\${t}\x1b]8;;\x1b\\`; // clickable in most modern terminals
  if (!share) console.log(K.wh + '  🎬 ' + link(url, K.or + K.bd + 'open my video + share page' + K.r) + K.dim + '   (or run again with --link to print it)' + K.r + '\n');
  if (share) { openUrl(url); console.log(K.or + '  ✻ opened in your browser: hit "Download video", then "Post on X".' + K.r + '\n'); }
  console.log(K.yl + '  ⭐ if this roasted you right, star it → ' + K.r + REPO);
  console.log(K.dim + '     (and follow github.com/snehaa-eth for the next one)' + K.r + '\n');
  process.exit(0);
}
main();
