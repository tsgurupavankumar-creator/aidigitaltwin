'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

type NodeRow = { id: string; parentId: string | null; kind: string; title: string; resourceCount: number; openRequests: number };
type Resource = { id: string; kind: string; title: string; url: string | null; contentRef: string | null; version: number };
const KINDS = ['NOTE', 'EXAMPLE', 'PRACTICE', 'VIDEO', 'AI_EXPLANATION'] as const;
const KIND_LABEL: Record<string, string> = { NOTE: 'Explanation / note', EXAMPLE: 'Worked example', PRACTICE: 'Practice', VIDEO: 'Video', AI_EXPLANATION: 'AI explanation' };
const inputClass = 'w-full rounded border border-paper-3 bg-paper-0 px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-plum';

/**
 * Faculty "Learning resources": attach explanations, examples, practice and links to the course's
 * syllabus concepts. Students see them on Concept Detail. Students' "Request resources" clicks show
 * here as open requests until a resource is added.
 */
export default function FacultyResourcesPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const [nodes, setNodes] = useState<NodeRow[] | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [resources, setResources] = useState<Resource[] | null>(null);
  const [form, setForm] = useState({ kind: 'NOTE', title: '', url: '', contentRef: '' });
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadNodes = useCallback(async () => {
    const res = await fetch(`/api/faculty/courses/${courseId}/twin/nodes`, { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(json.error || json.message || 'Could not load the course syllabus.');
    setNodes(json.nodes ?? []);
    setVersion(json.version ?? null);
  }, [courseId]);
  const loadResources = useCallback(async (nodeId: string) => {
    setResources(null);
    const res = await fetch(`/api/faculty/courses/${courseId}/twin/nodes/${nodeId}/resources`, { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(json.message || 'Could not load resources.');
    setResources(json.resources ?? []);
  }, [courseId]);

  useEffect(() => { loadNodes().catch((e) => setError(e.message)); }, [loadNodes]);
  useEffect(() => { if (selected) loadResources(selected).catch((e) => setError(e.message)); }, [selected, loadResources]);

  const reset = () => { setForm({ kind: 'NOTE', title: '', url: '', contentRef: '' }); setEditing(null); };
  const save = async () => {
    if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const body = editing
        ? { title: form.title, url: form.url || null, contentRef: form.contentRef || null }
        : { kind: form.kind, title: form.title, url: form.url || null, contentRef: form.contentRef || null };
      const res = await fetch(`/api/faculty/courses/${courseId}/twin/nodes/${selected}/resources${editing ? `/${editing}` : ''}`, {
        method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(json.message || 'Could not save the resource.');
      setNotice(editing ? 'Resource updated. Students see the new version now.' : 'Resource added. Students see it on this concept now.');
      reset();
      await Promise.all([loadResources(selected), loadNodes()]);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    if (!selected || !window.confirm('Remove this resource from the concept? Its history is kept.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await fetch(`/api/faculty/courses/${courseId}/twin/nodes/${selected}/resources/${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(json.message || 'Could not remove the resource.');
      setNotice('Resource removed.');
      await Promise.all([loadResources(selected), loadNodes()]);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const depth = (n: NodeRow): number => { let d = 0; let p = n.parentId; const byId = new Map((nodes ?? []).map((x) => [x.id, x])); while (p && d < 6) { d += 1; p = byId.get(p)?.parentId ?? null; } return d; };
  const current = nodes?.find((n) => n.id === selected);
  const totalRequests = (nodes ?? []).reduce((s, n) => s + n.openRequests, 0);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/faculty/courses/${courseId}`} className="text-xs text-plum underline">← Back to course</Link>
          <h1 className="font-fraunces italic text-3xl text-ink-0 mt-1">Learning resources</h1>
          <p className="text-sm text-ink-2">Attach explanations, worked examples, practice and links to each syllabus concept. Students see them on the concept’s page.</p>
        </div>
        {totalRequests > 0 && <span className="rounded bg-terracotta/10 border border-terracotta/30 px-3 py-1 text-xs text-terracotta">{totalRequests} open student request{totalRequests === 1 ? '' : 's'}</span>}
      </div>
      {error && <p role="alert" className="rounded border border-burgundy/30 bg-burgundy/10 p-3 text-sm text-burgundy">{error}</p>}
      {notice && <p role="status" className="rounded border border-olive/30 bg-olive/10 p-3 text-sm text-ink-1">{notice}</p>}

      {nodes === null ? <p role="status" className="text-sm text-ink-2">Loading syllabus concepts…</p>
        : nodes.length === 0 ? (
          <p className="rounded border border-paper-3 bg-paper-1 p-6 text-sm text-ink-2">This course has no syllabus concepts yet. They appear once a syllabus PDF has been uploaded for the course.</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <section aria-label="Syllabus concepts" className="rounded-md border border-paper-3 bg-paper-0">
              <p className="border-b border-paper-3 px-4 py-2 font-mono text-[10px] uppercase tracking-widest text-ink-3">Syllabus v{version} · {nodes.length} concepts</p>
              <ul className="max-h-[560px] overflow-y-auto divide-y divide-paper-3">
                {nodes.map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => { setSelected(n.id); reset(); setNotice(''); }} aria-current={selected === n.id}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm ${selected === n.id ? 'bg-plum/10 text-ink-0' : 'hover:bg-paper-1 text-ink-1'}`}
                      style={{ paddingLeft: `${16 + depth(n) * 16}px` }}>
                      <span><span className="mr-2 font-mono text-[10px] text-ink-3">{n.kind.toLowerCase()}</span>{n.title}</span>
                      <span className="flex shrink-0 gap-1 font-mono text-[10px]">
                        <span className="rounded bg-paper-2 px-1.5 py-0.5 text-ink-2">{n.resourceCount} res</span>
                        {n.openRequests > 0 && <span className="rounded bg-terracotta/15 px-1.5 py-0.5 text-terracotta">{n.openRequests} req</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Resources for the selected concept" className="space-y-4">
              {!current ? <p className="rounded border border-paper-3 bg-paper-1 p-6 text-sm text-ink-2">Choose a concept on the left to see and add its resources.</p> : (
                <>
                  <div className="rounded-md border border-paper-3 bg-paper-0 p-4 space-y-3">
                    <h2 className="font-semibold text-ink-0">{current.title}</h2>
                    {current.openRequests > 0 && <p className="text-xs text-terracotta">{current.openRequests} student{current.openRequests === 1 ? '' : 's'} asked for resources on this concept.</p>}
                    {resources === null ? <p role="status" className="text-sm text-ink-2">Loading…</p>
                      : resources.length === 0 ? <p className="text-sm text-ink-2">No resources yet. Students currently see “Request resources” on this concept.</p>
                        : (
                          <ul className="divide-y divide-paper-3">
                            {resources.map((r) => (
                              <li key={r.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                                <span>
                                  <span className="mr-2 rounded bg-paper-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-2">{KIND_LABEL[r.kind] ?? r.kind}</span>
                                  <span className="text-ink-0">{r.title}</span>
                                  {r.url && <span className="block break-all font-mono text-[11px] text-ink-3">{r.url}</span>}
                                  {r.contentRef && <span className="block text-xs text-ink-2 line-clamp-2">{r.contentRef}</span>}
                                  <span className="block font-mono text-[10px] text-ink-3">revision {r.version}</span>
                                </span>
                                <span className="flex shrink-0 gap-2 text-xs">
                                  <button type="button" className="text-plum underline" onClick={() => { setEditing(r.id); setForm({ kind: r.kind, title: r.title, url: r.url ?? '', contentRef: r.contentRef ?? '' }); }}>Edit</button>
                                  <button type="button" className="text-burgundy underline" disabled={busy} onClick={() => remove(r.id)}>Remove</button>
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                  </div>

                  <form className="rounded-md border border-paper-3 bg-paper-0 p-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                    <h3 className="font-mono text-[10px] uppercase tracking-widest text-ink-3">{editing ? 'Edit resource' : 'Add a resource'}</h3>
                    {!editing && (
                      <div>
                        <label htmlFor="res-kind" className="block text-xs text-ink-2 mb-1">Type</label>
                        <select id="res-kind" className={inputClass} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                          {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                      </div>
                    )}
                    <div>
                      <label htmlFor="res-title" className="block text-xs text-ink-2 mb-1">Title</label>
                      <input id="res-title" required maxLength={200} className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="res-url" className="block text-xs text-ink-2 mb-1">Link (optional, http or https)</label>
                      <input id="res-url" type="url" placeholder="https://" className={inputClass} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="res-content" className="block text-xs text-ink-2 mb-1">Text (optional): explanation, example or practice question</label>
                      <textarea id="res-content" rows={4} className={inputClass} value={form.contentRef} onChange={(e) => setForm({ ...form, contentRef: e.target.value })} />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy || !form.title.trim()} className="rounded bg-plum px-4 py-2 text-sm font-semibold text-paper-0 disabled:opacity-50">{busy ? 'Saving…' : editing ? 'Save changes' : 'Add resource'}</button>
                      {editing && <button type="button" className="rounded border border-paper-3 px-4 py-2 text-sm" onClick={reset}>Cancel</button>}
                    </div>
                  </form>
                </>
              )}
            </section>
          </div>
        )}
    </div>
  );
}
