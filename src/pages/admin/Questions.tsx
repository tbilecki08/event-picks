import { Fragment, useState } from 'react';
import { api, ApiError, usePoll, cx, fmtTime, isoToLocalInput, localInputToIso } from '../../lib';
import { Btn, Loading } from '../../ui';
import { errText, useAdmin } from './Admin';
import { ConfirmBtn } from './Queue';

interface AOpt { id: string; label: string; locked_count: number | null; locked_points: number | null }
interface AQ {
  id: string; category: string; prompt: string; type: string; sort: number; weight: number;
  odds_override: number | null; status: string; locks_at: string | null; pick_count: number;
  correct_option_id: string | null; numeric_actual: number | null; options: AOpt[];
}

const TYPES = [
  ['yes_no', 'Yes / No'], ['over_under', 'Over / Under'], ['multiple_choice', 'Multiple choice'], ['numeric', 'Number (tiebreaker)'],
] as const;
const statusStyle: Record<string, string> = {
  open: 'bg-emerald-900 text-emerald-200', locked: 'bg-gold text-ink', resolved: 'bg-ivory text-ink',
  void: 'bg-ink-3 text-muted line-through', draft: 'bg-ink-3 text-muted',
};
const input = 'w-full min-h-12 rounded-md bg-ivory text-ink px-3';

export default function Questions() {
  const { event } = useAdmin();
  const { data, refresh, setData } = usePoll(() => api<{ questions: AQ[]; tiebreaker_question_id: string | null }>('/api/admin/questions'), 15000);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (!data) return <Loading />;
  const qs = data.questions;
  const categories = [...new Set(qs.map((q) => q.category).filter(Boolean))];

  async function toggle(q: AQ, on: boolean) {
    setData((d) => d && { ...d, questions: d.questions.map((x) => x.id === q.id ? { ...x, status: on ? 'open' : 'draft' } : x) });
    try { await api(`/api/admin/questions/${q.id}`, { method: 'PUT', json: { status: on ? 'open' : 'draft' } }); } catch {}
    refresh();
  }

  async function move(i: number, dir: -1 | 1) {
    const ids = qs.map((q) => q.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length || qs[j].category !== qs[i].category) return; // move within its category only
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await api('/api/admin/questions/reorder', { json: { ids } });
    refresh();
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <div className="flex-1">
          <h1 className="font-display text-2xl font-bold text-gold">Questions ({qs.length})</h1>
          <p className="text-xs text-muted">{qs.filter((q) => q.status !== 'draft').length} on · {qs.filter((q) => q.status === 'draft').length} off. Tick a box to show a question to guests.</p>
        </div>
        <Btn onClick={() => setAdding(!adding)}>{adding ? 'Close' : '+ New'}</Btn>
      </div>
      {adding && <Editor tz={event.timezone} categories={categories} onDone={() => { setAdding(false); refresh(); }} />}
      {qs.map((q, i) => (<Fragment key={q.id}>
        {(i === 0 || qs[i - 1].category !== q.category) && (() => {
          const inCat = qs.filter((x) => x.category === q.category);
          const on = inCat.filter((x) => x.status !== 'draft').length;
          return (
            <h2 className="rule font-display text-lg font-bold tracking-widest uppercase pt-3">
              {q.category} <span className="font-sans text-xs font-normal normal-case tracking-normal text-muted">{on} on / {inCat.length}</span>
            </h2>
          );
        })()}
        <div key={q.id} className={cx('rounded-lg border transition', q.status === 'draft' ? 'bg-ink border-ivory/5 opacity-50' : 'bg-ink-2 border-ivory/10')}>
          <div className="flex items-stretch">
            <label className="flex items-center pl-3 pr-1 no-print" title={q.status === 'draft' ? 'Off: hidden from guests' : 'On: guests can see it'}>
              <input type="checkbox" className="w-6 h-6 accent-gold"
                checked={q.status !== 'draft'}
                disabled={q.status !== 'draft' && q.status !== 'open'}
                onChange={(e) => toggle(q, e.target.checked)}
                aria-label={q.status === 'draft' ? 'Turn on' : 'Turn off'} />
            </label>
            <div className="flex flex-col no-print">
              <button aria-label="Move up" className="px-2 min-h-8 text-muted disabled:opacity-20" disabled={i === 0 || qs[i - 1].category !== q.category} onClick={() => move(i, -1)}>▲</button>
              <button aria-label="Move down" className="px-2 min-h-8 text-muted disabled:opacity-20" disabled={i === qs.length - 1 || qs[i + 1].category !== q.category} onClick={() => move(i, 1)}>▼</button>
            </div>
            <button className="flex-1 text-left py-2 pr-3" onClick={() => setEditing(editing === q.id ? null : q.id)}>
              <div className="flex gap-2 items-center text-[11px] uppercase tracking-wider">
                <span className="font-display font-black text-base text-gold normal-case tracking-normal min-w-7">#{i + 1}</span>
                <span className={cx('px-1.5 py-0.5 rounded font-bold', statusStyle[q.status])}>{q.status === 'draft' ? 'off' : q.status === 'open' ? 'on' : q.status}</span>
                {q.weight !== 1 && <span className="text-gold font-bold">{q.weight}×</span>}
                {q.odds_override != null && <span className="text-gold">fixed {q.odds_override}×</span>}
                {q.id === data.tiebreaker_question_id && <span className="text-gold font-bold">tiebreaker</span>}
                <span className="ml-auto text-muted normal-case tracking-normal">{q.pick_count} picks</span>
              </div>
              <p className="font-semibold mt-1 leading-snug">{q.prompt}</p>
              {q.locks_at && q.status === 'open' && <p className="text-xs text-gold">Held open until {fmtTime(q.locks_at, event.timezone, true)}</p>}
            </button>
          </div>
          {editing === q.id && <div className="border-t border-ivory/10 p-3"><Editor q={q} tz={event.timezone} categories={categories} onDone={() => { refresh(); }} onClose={() => setEditing(null)} /></div>}
        </div>
      </Fragment>))}
    </div>
  );
}

const NEW_CAT = '__new__';

function Editor({ q, tz, categories, onDone, onClose }: { q?: AQ; tz: string; categories: string[]; onDone: () => void; onClose?: () => void }) {
  const [category, setCategory] = useState(q?.category ?? categories[0] ?? 'General');
  const [addingCat, setAddingCat] = useState(false);
  const options = categories.includes(category) || !category ? categories : [...categories, category];
  const [prompt, setPrompt] = useState(q?.prompt ?? '');
  const [type, setType] = useState(q?.type ?? 'yes_no');
  const [opts, setOpts] = useState<{ id?: string; label: string }[]>(q?.options.map((o) => ({ id: o.id, label: o.label })) ?? [{ label: '' }, { label: '' }, { label: '' }]);
  const [weight, setWeight] = useState(String(q?.weight ?? 1));
  const [override, setOverride] = useState(q?.odds_override != null ? String(q.odds_override) : '');
  const [locksAt, setLocksAt] = useState(isoToLocalInput(q?.locks_at, tz));
  const [draft, setDraft] = useState(q?.status === 'draft');
  const [reopenMin, setReopenMin] = useState('15');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = !q || q.status === 'open' || q.status === 'draft';
  const typeChanged = Boolean(q) && type !== q!.type;
  const [clearPicks, setClearPicks] = useState<number | null>(null); // picks that a type change would clear

  function changeType(t: string) {
    setType(t); setClearPicks(null);
    if (t === 'multiple_choice') {
      // start from the current answers (e.g. Yes / No) plus a blank one to fill in
      const cur = opts.filter((o) => o.label.trim()).map((o) => ({ label: o.label }));
      setOpts(q && t !== q.type ? [...cur, { label: '' }].slice(0, 12) : q ? q.options.map((o) => ({ id: o.id, label: o.label })) : opts);
    } else if (q && t === q.type) {
      setOpts(q.options.map((o) => ({ id: o.id, label: o.label })));
    }
  }

  async function run(fn: () => Promise<unknown>, done = 'Saved.') {
    setBusy(true); setErr(''); setOk('');
    try { if ((await fn()) !== false) { setOk(done); onDone(); } } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }

  function save(confirmClear = false) {
    const json: Record<string, unknown> = {
      category, prompt,
      options: type === 'multiple_choice' || (q && !typeChanged) ? opts.filter((o) => o.label.trim()) : undefined,
    };
    if (typeChanged) {
      json.type = type;
      if (type === 'multiple_choice') json.options = opts.filter((o) => o.label.trim()).map((o) => ({ label: o.label }));
      if (confirmClear) json.clear_picks = true;
    }
    if (editable) {
      json.weight = Number(weight);
      json.odds_override = override === '' ? null : Number(override);
      json.locks_at = localInputToIso(locksAt, tz);
      json.status = draft ? 'draft' : 'open';
    }
    if (!q) {
      return run(() => api('/api/admin/questions', { json: { ...json, type } }), 'Question added.');
    }
    return run(async () => {
      try { await api(`/api/admin/questions/${q.id}`, { method: 'PUT', json }); setClearPicks(null); }
      catch (e) {
        if (e instanceof ApiError && e.code === 'type_change_clears_picks') { setClearPicks(e.data?.picks ?? 1); return false; }
        throw e;
      }
    }, typeChanged ? 'Type changed.' : 'Saved.');
  }

  return (
    <div className="space-y-3 rounded-md bg-ink-3 p-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-muted min-w-0">Category
          {addingCat ? (
            <span className="flex gap-1">
              <input className={input} autoFocus value={category} onChange={(e) => setCategory(e.target.value)} placeholder="New category" maxLength={60} />
              <button type="button" aria-label="Back to list" className="px-2 text-muted"
                onClick={() => { setAddingCat(false); if (!category.trim()) setCategory(categories[0] ?? 'General'); }}>✕</button>
            </span>
          ) : (
            <select className={input} value={category}
              onChange={(e) => { if (e.target.value === NEW_CAT) { setAddingCat(true); setCategory(''); } else setCategory(e.target.value); }}>
              {options.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value={NEW_CAT}>+ New category…</option>
            </select>
          )}
        </label>
        <label className="text-xs text-muted min-w-0">Type
          <select className={input} value={type} disabled={Boolean(q) && !editable} onChange={(e) => changeType(e.target.value)}>
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></label>
      </div>
      <label className="block text-xs text-muted">Question
        <textarea className={cx(input, 'py-2 min-h-20')} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></label>

      {typeChanged && type !== 'multiple_choice' && (
        <p className="text-xs text-muted">Answers will be {type === 'yes_no' ? 'Yes / No' : type === 'over_under' ? 'Over / Under' : 'a number guests type in'}.</p>
      )}
      {(type === 'multiple_choice' || (q && !typeChanged && type !== 'numeric')) && (
        <div className="space-y-2">
          <div className="text-xs text-muted">Answers {!editable && '(locked: you can only fix typos)'}</div>
          {opts.map((o, i) => (
            <div key={i} className="flex gap-2">
              <input className={input} value={o.label} onChange={(e) => setOpts(opts.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} placeholder={`Answer ${i + 1}`} />
              {editable && type === 'multiple_choice' && opts.length > 2 &&
                <Btn variant="dark" onClick={() => setOpts(opts.filter((_, j) => j !== i))}>✕</Btn>}
            </div>
          ))}
          {editable && type === 'multiple_choice' && opts.length < 12 &&
            <Btn variant="ghost" onClick={() => setOpts([...opts, { label: '' }])}>+ Answer</Btn>}
        </div>
      )}

      {editable && (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-muted">Weight
            <select className={input} value={weight} onChange={(e) => setWeight(e.target.value)}>
              <option value="1">1× normal</option><option value="2">2× big moment</option><option value="3">3× huge</option>
            </select></label>
          <label className="text-xs text-muted">Fixed odds (optional)
            <input className={input} inputMode="decimal" value={override} onChange={(e) => setOverride(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 3 = 30 pts" /></label>
          <label className="col-span-2 text-xs text-muted">Hold open until (optional, overrides global lock; {tz})
            <input type="datetime-local" className={input} value={locksAt} onChange={(e) => setLocksAt(e.target.value)} /></label>
          <label className="col-span-2 flex items-center gap-2 text-sm min-h-12">
            <input type="checkbox" className="w-6 h-6 accent-gold" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
            Draft (hidden from guests)
          </label>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Btn disabled={busy || !prompt.trim()} onClick={() => save()}>{q ? 'Save' : 'Add question'}</Btn>
        {onClose && <Btn variant="dark" onClick={onClose}>Close</Btn>}
      </div>
      {clearPicks != null && (
        <div className="rounded-md border-2 border-red-400/70 bg-oxblood/40 p-3 space-y-2">
          <p className="text-sm">{clearPicks} {clearPicks === 1 ? 'guest has' : 'guests have'} already picked this question. Changing the type clears {clearPicks === 1 ? 'that pick' : 'those picks'} so everyone picks again.</p>
          <div className="grid grid-cols-2 gap-2">
            <Btn variant="dark" onClick={() => { setClearPicks(null); changeType(q!.type); }}>Keep the old type</Btn>
            <Btn variant="red" onClick={() => save(true)}>Change type</Btn>
          </div>
        </div>
      )}

      {q && (
        <div className="border-t border-ivory/10 pt-3 space-y-2">
          <div className="text-xs text-muted">Status controls</div>
          <div className="flex flex-wrap gap-2">
            {q.status === 'open' && <ConfirmBtn onConfirm={() => run(() => api(`/api/admin/questions/${q.id}/lock`, { json: {} }), 'Locked. Odds frozen.')}>Lock now</ConfirmBtn>}
            {q.status !== 'void' && q.status !== 'draft' &&
              <ConfirmBtn onConfirm={() => run(() => api(`/api/admin/questions/${q.id}/void`, { json: {} }), 'Voided.')} confirmText="Void: nobody scores">Void</ConfirmBtn>}
            {(q.status === 'locked' || q.status === 'void') && (
              <div className="flex gap-2 items-center">
                <input className="w-16 min-h-12 rounded-md bg-ivory text-ink px-2" inputMode="numeric" value={reopenMin} onChange={(e) => setReopenMin(e.target.value.replace(/\D/g, ''))} />
                <ConfirmBtn onConfirm={() => run(() => api(`/api/admin/questions/${q.id}/reopen`, { json: { minutes: Number(reopenMin || 15) } }), 'Re-opened.')}
                  confirmText="Odds reset. Sure?">Re-open (min)</ConfirmBtn>
              </div>
            )}
            <ConfirmBtn variant="red" onConfirm={() => run(() => api(`/api/admin/questions/${q.id}`, { method: 'DELETE' }), 'Deleted.')} confirmText="Delete + all picks?">Delete</ConfirmBtn>
          </div>
          {(q.status === 'locked' || q.status === 'resolved') && <p className="text-xs text-muted">Resolve from the Results tab.</p>}
        </div>
      )}
      {err && clearPicks == null && <p className="text-sm text-red-300">{err}</p>}
      {ok && <p className="text-sm text-gold">{ok}</p>}
    </div>
  );
}
