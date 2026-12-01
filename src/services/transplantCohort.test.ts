import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { extractDiagnosisLine, isTransplantRecipientDiagnosis } from './enterpriseReviewService';

describe('isTransplantRecipientDiagnosis', () => {
    it.each([
        'S/P renal transplant recipient (10.3.24)',
        'CKD 5D, post renal transplant',
        'Status post renal transplantation receipent (30/1/23)',
        'Renal transplant done on 06/2021',
        'post liver transplant recipient',
        'POST RENAL TRANSPLANT RECIPIENT 14\\9\\25',
    ])('counts "%s" as a recipient', (dx) => {
        expect(isTransplantRecipientDiagnosis(dx)).toBe(true);
    });

    it.each([
        'Renal transplant donor - left donor',
        'Renal Transplant Donor',
        'CKD stage 3, HTN',
        '',
        null,
    ])('does not count "%s"', (dx) => {
        expect(isTransplantRecipientDiagnosis(dx as any)).toBe(false);
    });
});

describe('extractDiagnosisLine', () => {
    it('reads only the Diagnosis line', () => {
        const notes = 'Place: Erode\nDiagnosis: S/P renal transplant recipient\nReview: 12/12/2026\nAdvice: transplant clinic';
        expect(extractDiagnosisLine(notes).trim()).toBe('S/P renal transplant recipient');
    });

    it('returns empty when there is no Diagnosis line', () => {
        expect(extractDiagnosisLine('Advice: transplant work-up')).toBe('');
    });
});
