import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { coachingApi } from './api';
import { useAiAction } from '../../shared/hooks/useAiAction';

export function useSkillGap(/** @type {any} */ targetRole) {
  return useAiAction(() => coachingApi.getSkillGap(targetRole));
}

export function useLatestSkillGap() {
  return useQuery({
    queryKey: ['coaching', 'skill-gap', 'latest'],
    queryFn: coachingApi.getLatestSkillGap,
  });
}

// Plain request/response for now (not the SSE token-stream the full
// architecture calls for in §13) — kept simple here since this scaffold has
// no live backend to stream from yet; swapping in EventSource later only
// touches this hook, not the page.
export function useCoachingChat() {
  const queryClient = useQueryClient();
  const [sessionId, setSessionId] = useState(/** @type {any} */ (null));
  const [messages, setMessages] = useState(/** @type {any[]} */ ([]));
  const [pending, setPending] = useState(/** @type {any} */ (null)); // { runId, description }: an action the coach is waiting for the user to approve or reject

  const ensureSession = useMutation({
    mutationFn: coachingApi.createSession,
    onSuccess: (data) => setSessionId(data.id),
  });

  const send = useMutation({
    mutationFn: async (text) => {
      let activeSessionId = sessionId;
      if (!activeSessionId) {
        const session = await ensureSession.mutateAsync();
        activeSessionId = session.id;
      }
      setMessages((prev) => [...prev, { role: 'user', text }]);
      const reply = await coachingApi.sendMessage(activeSessionId, text);
      return reply;
    },
    onError: (err) => toast.error(err.message || 'The coach could not answer. Please try again.'),
    onSuccess: (reply) => {
      setMessages((prev) => [...prev, { role: 'assistant', text: reply.message }]);
      setPending(reply.pendingRun ?? null);
      queryClient.invalidateQueries({ queryKey: ['coaching', 'sessions'] });
    },
  });

  const decide = useMutation({
    mutationFn: (/** @type {any} */ { runId, decision }) => coachingApi.decideRun(runId, decision),
    onError: (err) =>
      toast.error(err.message || 'Your decision could not be saved. Please try again.'),
    onSuccess: (outcome, { decision }) => {
      setPending(null);
      const fallback = decision === 'approve' ? 'Done.' : 'Okay, I will not do that.';
      setMessages((prev) => [...prev, { role: 'assistant', text: outcome.reply || fallback }]);
    },
  });

  return {
    messages,
    sendMessage: send.mutate,
    isSending: send.isPending,
    pending,
    decide: (/** @type {any} */ decision) =>
      pending && decide.mutate({ runId: /** @type {any} */ (pending).runId, decision }),
    isDeciding: decide.isPending,
  };
}
