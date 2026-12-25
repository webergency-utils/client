import { describe, it, expect, beforeEach, vi } from 'vitest';
import { computeRetryDelay, normalizeRetry, retryDelay, shouldRetry } from '../src/retry';

describe( 'retry', () =>
{
    beforeEach(() =>
    {
        vi.clearAllMocks();
    });

    it( 'should use exponential backoff when Retry-After is absent', () =>
    {
        expect( retryDelay( 0, null )).toBe( 250 );
        expect( retryDelay( 1, null )).toBe( 500 );
        expect( retryDelay( 10, null )).toBe( 30_000 );
    });

    it( 'should honor Retry-After seconds and HTTP-date and cap at 30 seconds', () =>
    {
        expect( retryDelay( 0, '2' )).toBe( 2000 );
        expect( retryDelay( 0, '86400' )).toBe( 30_000 );

        const at = Date.now() + 1500;

        expect( retryDelay( 0, new Date( at ).toUTCString())).toBeGreaterThanOrEqual( 0 );
        expect( retryDelay( 0, new Date( at ).toUTCString())).toBeLessThanOrEqual( 1500 );
        expect( retryDelay( 0, 'Thu, 01 Jan 2099 00:00:00 GMT' )).toBe( 30_000 );
    });

    it( 'should apply a custom delay function', () =>
    {
        const retry = normalizeRetry({ delay : () => 0, jitter : false });

        expect( computeRetryDelay( 3, '9', retry )).toBe( 0 );
    });

    it( 'should add jitter when enabled', () =>
    {
        const retry = normalizeRetry({ delay : () => 1000, jitter : 0.2 });

        expect( computeRetryDelay( 0, null, retry, () => 1 )).toBe( 1200 );
        expect( computeRetryDelay( 0, null, retry, () => 0 )).toBe( 1000 );
    });

    it( 'should treat jitter true as 20 percent', () =>
    {
        const retry = normalizeRetry({ delay : () => 100, jitter : true });

        expect( retry.jitter ).toBe( 0.2 );
        expect( computeRetryDelay( 0, null, retry, () => 0.5 )).toBe( 110 );
    });

    it( 'should not retry past the limit or unsafe methods', () =>
    {
        const retry = normalizeRetry({ limit : 1 });

        expect( shouldRetry({ attempt : 1, method : 'GET', retry, status : 503 })).toBe( false );
        expect( shouldRetry({ attempt : 0, method : 'POST', retry, status : 503 })).toBe( false );
        expect( shouldRetry({ attempt : 0, method : 'GET', retry, status : 503 })).toBe( true );
        expect( shouldRetry({ attempt : 0, method : 'GET', retry, error : new Error( 'net' ) })).toBe( true );
    });

    it( 'should treat a numeric retry option as a limit', () =>
    {
        const retry = normalizeRetry( 3 );

        expect( retry.limit ).toBe( 3 );
        expect( retry.jitter ).toBe( 0 );
        expect( retry.methods.has( 'GET' )).toBe( true );

        const custom = normalizeRetry({ methods : [ 'post' ], statusCodes : [ 500 ] });

        expect( custom.methods.has( 'POST' )).toBe( true );
        expect( custom.statusCodes.has( 500 )).toBe( true );
    });

    it( 'should ignore whitespace, Infinity, or non-date Retry-After values', () =>
    {
        expect( retryDelay( 0, 'nope' )).toBe( 250 );
        expect( retryDelay( 0, '   ' )).toBe( 250 );
        expect( retryDelay( 0, 'Infinity' )).toBe( 250 );
    });

    it( 'should sanitize non-finite, negative, and fractional retry limits and jitter', () =>
    {
        expect( normalizeRetry( NaN ).limit ).toBe( 0 );
        expect( normalizeRetry( Infinity ).limit ).toBe( 0 );
        expect( normalizeRetry( -5 ).limit ).toBe( 0 );
        expect( normalizeRetry( 2.9 ).limit ).toBe( 2 );

        expect( normalizeRetry({ limit : NaN, jitter : NaN })).toMatchObject({ limit : 0, jitter : 0 });
        expect( normalizeRetry({ limit : Infinity, jitter : Infinity })).toMatchObject({ limit : 0, jitter : 0 });
        expect( normalizeRetry({ limit : -1, jitter : -0.5 })).toMatchObject({ limit : 0, jitter : 0 });
        expect( normalizeRetry({ limit : 1.7, jitter : 0.3 })).toMatchObject({ limit : 1, jitter : 0.3 });
    });

    it( 'should clamp non-finite and negative custom retry delays to 0', () =>
    {
        expect( computeRetryDelay( 0, null, normalizeRetry({ delay : () => -100 }))).toBe( 0 );
        expect( computeRetryDelay( 0, null, normalizeRetry({ delay : () => NaN, jitter : 0.5 }))).toBe( 0 );
        expect( computeRetryDelay( 0, null, normalizeRetry({ delay : () => Infinity, jitter : 0.5 }))).toBe( 0 );
    });
});
