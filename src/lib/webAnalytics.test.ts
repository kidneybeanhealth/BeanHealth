import { describe, expect, it } from 'vitest';
import { cleanAnalyticsEvent } from './webAnalytics';

const clean = (url: string) => cleanAnalyticsEvent({ type: 'pageview', url } as any)?.url;

describe('cleanAnalyticsEvent', () => {
    it('drops query strings and hashes, where auth codes and tokens travel', () => {
        expect(clean('https://www.beanhealth.in/login?code=abc123&state=x#access_token=secret'))
            .toBe('https://www.beanhealth.in/login');
        expect(clean('https://www.beanhealth.in/f/KKC-OP?desk=1')).toBe('https://www.beanhealth.in/f/KKC-OP');
    });
    it('replaces ids in the path', () => {
        expect(clean('https://www.beanhealth.in/enterprise-dashboard/doctors/1fd98796-61ac-4fdb-bd4e-607b7e35e9b1/dashboard'))
            .toBe('https://www.beanhealth.in/enterprise-dashboard/doctors/:id/dashboard');
        expect(clean('https://www.beanhealth.in/patient/123456')).toBe('https://www.beanhealth.in/patient/:id');
    });
    it('sends nothing for an unparseable URL', () => {
        expect(cleanAnalyticsEvent({ type: 'pageview', url: 'not a url' } as any)).toBeNull();
    });
});
