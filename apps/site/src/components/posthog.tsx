import { useEffect } from 'react';

const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
const key = env?.VITE_POSTHOG_KEY;
const host = env?.VITE_POSTHOG_HOST;

export function PostHogAnalytics() {
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    void import('posthog-js').then(({ default: posthog }) => {
      if (stopped) return;
      posthog.init(key, {
        api_host: host || 'https://us.i.posthog.com',
        persistence: 'memory',
        autocapture: false,
        // Client-side route changes are page views too.
        capture_pageview: 'history_change',
        capture_pageleave: false,
        disable_session_recording: true,
        opt_out_capturing_by_default: false,
        respect_dnt: true,
      });
    });
    return () => {
      stopped = true;
    };
  }, []);

  return null;
}
