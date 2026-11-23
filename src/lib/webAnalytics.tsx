/**
 * Vercel Web Analytics, shared by the main app and BeanHealth Connect.
 *
 * Vercel's analytics is cookieless and stores no IP, but it does record the page
 * URL. In a hospital app a URL can carry things that must not leave it, so every
 * event is cleaned before it is sent:
 *
 *   · the query string and hash are dropped. Sign-in callbacks put one-time
 *     auth codes and tokens there, and the feedback desk link adds ?desk=1;
 *   · ids in the path (doctor UUIDs, long numbers) become ":id", so the
 *     dashboard groups pages by kind rather than by person.
 *
 * Off in the Android app: Capacitor serves from a local origin where Vercel's
 * /_vercel/insights script does not exist, and that traffic is not website
 * traffic anyway.
 */
import React from 'react';
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';
import { Capacitor } from '@capacitor/core';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_NUMBER = /\/\d{4,}(?=\/|$)/g;

export const cleanAnalyticsEvent = (event: BeforeSendEvent): BeforeSendEvent | null => {
    try {
        const url = new URL(event.url);
        url.search = '';
        url.hash = '';
        url.pathname = url.pathname.replace(UUID, ':id').replace(LONG_NUMBER, '/:id');
        return { ...event, url: url.toString() };
    } catch {
        return null; // unparseable URL: send nothing rather than something raw
    }
};

const WebAnalytics: React.FC = () => {
    if (Capacitor.isNativePlatform()) return null;
    return <Analytics beforeSend={cleanAnalyticsEvent} />;
};

export default WebAnalytics;
