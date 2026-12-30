'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { needsStepUp, type Env } from '@/lib/policy';
import { PasskeyRequiredError, performAction, stepUp } from './client-api';
import { ConfirmSheet, LinkSheet, Toast } from './Sheets';

/** The verbs the confirm-sheet flow can run. Deploy has its own flow; reads need no confirmation. */
export type ActionVerb = 'pm2-restart' | 'git-fetch' | 'git-pull' | 'git-checkout' | 'rc-start' | 'rc-stop' | 'rc-link';

export interface UIAction {
  verb: ActionVerb;
  server: string;
  /** A pm2 process name for pm2 verbs, otherwise a registered project name. */
  target: string;
  arg?: string;
  env: Env;
  title: string;
  detail: string;
}

export function buildAction(a: Omit<UIAction, 'detail'> & { detail?: string }): UIAction {
  return { ...a, detail: a.detail ?? `${a.target} on ${a.server} · ${a.env}` };
}

/** pm2 restarts by name, so every process sharing the name restarts; say so before confirming. */
export function restartDetail(name: string, server: string, env: Env, sameName: number): string {
  const what = sameName > 1 ? `all ${sameName} processes named ${name}` : name;
  return `${what} on ${server} · ${env}`;
}

/** Shared confirm → Face ID → act → refresh loop, used by the server and project screens. */
export function useActionRunner(onChanged: () => void) {
  const router = useRouter();
  const [pending, setPending] = useState<UIAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ link: string; project: string } | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const say = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), kind === 'ok' ? 3000 : 6000);
  }, []);

  const confirm = useCallback(async () => {
    if (!pending) return;
    const a = pending;
    setBusy(true);
    try {
      const action = { verb: a.verb, server: a.server, target: a.target, arg: a.arg };
      const token = needsStepUp(a.env, a.verb) ? await stepUp(action) : undefined;
      const r = await performAction(action, token);
      setPending(null);
      if (!r.ok) say('err', r.error ?? `${a.title} failed`);
      else if (r.link) setLink({ link: r.link, project: a.target });
      else if (a.verb === 'rc-start') say('err', 'Claude started but printed no link yet — tap Link in a few seconds.');
      else say('ok', `${a.title} — done${r.ms ? ` in ${(r.ms / 1000).toFixed(1)} s` : ''}`);
      onChanged();
    } catch (e) {
      if (e instanceof PasskeyRequiredError) {
        setPending(null);
        router.push('/settings/passkey');
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      say('err', /abort|cancel|NotAllowed/i.test(msg) ? 'Face ID cancelled.' : msg);
    } finally {
      setBusy(false);
    }
  }, [pending, onChanged, say, router]);

  return { pending, setPending, busy, setBusy, link, setLink, toast, say, confirm };
}

export function ActionSheets({ runner }: { runner: ReturnType<typeof useActionRunner> }) {
  return (
    <>
      {runner.pending && (
        <ConfirmSheet
          action={runner.pending}
          stepUp={needsStepUp(runner.pending.env, runner.pending.verb)}
          busy={runner.busy}
          onCancel={() => runner.setPending(null)}
          onConfirm={runner.confirm}
        />
      )}
      {runner.link && <LinkSheet link={runner.link.link} project={runner.link.project} onClose={() => runner.setLink(null)} />}
      <Toast toast={runner.toast} />
    </>
  );
}
