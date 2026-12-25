import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import CookieJar from '../src/cookie-jar';

describe( 'CookieJar', () =>
{
    let jar: CookieJar;

    beforeEach(() =>
    {
        jar = new CookieJar();
    });

    afterEach(() =>
    {
        vi.useRealTimers();
    });

    it( 'should store and return a cookie for the same URL', () =>
    {
        // Arrange
        jar.set( 'https://example.com/app', 'sid=abc; Path=/' );

        // Act
        const header = jar.get( 'https://example.com/app/page' );

        // Assert
        expect( header ).toBe( 'sid=abc' );
    });

    it( 'should store and serialize cookie names and values verbatim without encoding or decoding', () =>
    {
        jar.set( 'https://example.com/', 'q=a b; Path=/' );
        jar.set( 'https://example.com/', 'promo=50%off; Path=/foo%bar' );
        jar.set( 'https://example.com/', 'b64=abc==; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( 'q=a b; b64=abc==' );
        expect( jar.get( 'https://example.com/foo%bar' )).toBe( 'promo=50%off; q=a b; b64=abc==' );
        expect( jar.cookies().find( c => c.name === 'promo' )?.value ).toBe( '50%off' );
    });

    it( 'should reject cookies whose name or value contains control characters', () =>
    {
        jar.set( 'https://example.com/', 'bad\x00name=1; Path=/' );
        jar.set( 'https://example.com/', 'bad\x1fname=1; Path=/' );
        jar.set( 'https://example.com/', 'bad\x7fname=1; Path=/' );
        jar.set( 'https://example.com/', 'ok=bad\x00val; Path=/' );
        jar.set( 'https://example.com/', 'ok2=bad\nval; Path=/' );
        jar.set( 'https://example.com/', 'ok3=bad\x7fval; Path=/' );
        jar.set( 'https://example.com/', 'good=1; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( 'good=1' );
        expect( jar.cookies()).toHaveLength( 1 );
    });

    it( 'should omit Secure cookies on http URLs', () =>
    {
        jar.set( 'https://example.com/', 'sid=1; Path=/; Secure' );

        expect( jar.get( 'http://example.com/' )).toBe( '' );
        expect( jar.get( 'https://example.com/' )).toBe( 'sid=1' );
    });

    it( 'should drop expired cookies', () =>
    {
        jar.set( 'https://example.com/', 'sid=1; Path=/; Max-Age=0' );

        expect( jar.get( 'https://example.com/' )).toBe( '' );
        expect( jar.cookies()).toHaveLength( 0 );
    });

    it( 'should store empty and literal deleted values normally and only delete via expiration', () =>
    {
        jar.set( 'https://example.com/', 'sid=1; Path=/' );
        jar.set( 'https://example.com/', 'sid=deleted; Path=/' );
        jar.set( 'https://example.com/', 'flag=; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( 'sid=deleted; flag=' );

        jar.set( 'https://example.com/', 'sid=deleted; Path=/; Max-Age=0' );

        expect( jar.get( 'https://example.com/' )).toBe( 'flag=' );

        jar.set( 'https://example.com/', 'flag=; Path=/; Max-Age=0' );

        expect( jar.get( 'https://example.com/' )).toBe( '' );
        expect( jar.cookies()).toHaveLength( 0 );
    });

    it( 'should ignore malformed Set-Cookie strings without an equals sign or cookie name', () =>
    {
        jar.set( 'https://example.com/', 'sid=1; Path=/' );
        jar.set( 'https://example.com/', 'sid' );
        jar.set( 'https://example.com/', '=val; Path=/' );
        jar.set( 'https://example.com/', '   =val; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( 'sid=1' );
    });

    it( 'should reject mismatched, public-suffix, and trailing-dot public-suffix Domain cookies', () =>
    {
        jar.set( 'https://example.com/', 'sid=1; Domain=other.com; Path=/' );
        jar.set( 'https://example.com/', 'tld=1; Domain=com; Path=/' );
        jar.set( 'https://example.com./', 'tldDot=1; Domain=com.; Path=/' );
        jar.set( 'https://bbc.co.uk/', 'uk=1; Domain=co.uk; Path=/' );
        jar.set( 'https://bbc.co.uk./', 'ukDot=1; Domain=co.uk.; Path=/' );
        jar.set( 'https://127.0.0.1/', 'ip=1; Domain=127.0.0.1; Path=/' );
        jar.set( 'https://127.0.0.1/', 'badIp=1; Domain=127.0.0.2; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( '' );
        expect( jar.get( 'https://other.com/' )).toBe( '' );
        expect( jar.get( 'https://example.com./' )).toBe( '' );
        expect( jar.get( 'https://other.com./' )).toBe( '' );
        expect( jar.get( 'https://bbc.co.uk/' )).toBe( '' );
        expect( jar.get( 'https://other.co.uk/' )).toBe( '' );
        expect( jar.get( 'https://bbc.co.uk./' )).toBe( '' );
        expect( jar.get( 'https://other.co.uk./' )).toBe( '' );
        expect( jar.get( 'https://127.0.0.1/' )).toBe( 'ip=1' );
        expect( jar.cookies().find( c => c.name === 'ip' )?.hostOnly ).toBe( true );
        expect( jar.cookies()).toHaveLength( 1 );
    });

    it( 'should keep host-only cookies restricted to the exact host while Domain cookies match subdomains', () =>
    {
        jar.set( 'https://example.com/', 'hostOnly=1; Path=/' );
        jar.set( 'https://example.com/', 'shared=1; Domain=example.com; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( 'hostOnly=1; shared=1' );
        expect( jar.get( 'https://sub.example.com/' )).toBe( 'shared=1' );
        expect( jar.cookies().find( c => c.name === 'hostOnly' )?.hostOnly ).toBe( true );
        expect( jar.cookies().find( c => c.name === 'shared' )?.hostOnly ).toBe( false );
    });

    it( 'should normalize uppercase Domain attributes and ignore dot-only Domain values', () =>
    {
        jar.set( 'https://www.example.com/', 'sid=1; Domain=Example.COM; Path=/' );
        jar.set( 'https://www.example.com/', 'dot=1; Domain=.; Path=/' );

        expect( jar.get( 'https://example.com/' )).toBe( 'sid=1' );
        expect( jar.get( 'https://www.example.com/' )).toBe( 'sid=1; dot=1' );
        expect( jar.cookies().find( c => c.name === 'dot' )?.hostOnly ).toBe( true );
    });

    it( 'should isolate multi-part TLD registrable domains such as co.uk and co.jp', () =>
    {
        jar.set( 'https://a.bbc.co.uk/', 'sid=uk; Domain=bbc.co.uk; Path=/' );

        expect( jar.get( 'https://b.bbc.co.uk/' )).toBe( 'sid=uk' );
        expect( jar.get( 'https://other.co.uk/' )).toBe( '' );
    });

    it( 'should compute RFC 6265 default paths and match paths strictly', () =>
    {
        jar.set( 'https://example.com/auth/login', 'a=1' );
        jar.set( 'https://example.com/login', 'b=2' );
        jar.set( 'https://example.com/auth/sub', 'c=3; Path=relative' );
        jar.set( 'https://example.com/', 'd=4; Path=/app' );
        jar.set( 'https://example.com/', 'e=5; Path=/api/' );
        jar.set( 'custom:', 'emptyPath=1' );
        jar.set( 'mailto:user@example.com', 'opaquePath=2' );

        expect( jar.cookies().find( c => c.name === 'a' )?.path ).toBe( '/auth' );
        expect( jar.cookies().find( c => c.name === 'b' )?.path ).toBe( '/' );
        expect( jar.cookies().find( c => c.name === 'c' )?.path ).toBe( '/auth' );
        expect( jar.cookies().find( c => c.name === 'd' )?.path ).toBe( '/app' );
        expect( jar.cookies().find( c => c.name === 'e' )?.path ).toBe( '/api/' );
        expect( jar.cookies().find( c => c.name === 'emptyPath' )?.path ).toBe( '/' );
        expect( jar.cookies().find( c => c.name === 'opaquePath' )?.path ).toBe( '/' );
        expect( jar.get( 'custom:' )).toBe( 'emptyPath=1' );
        expect( jar.get( 'mailto:user@example.com' )).toBe( '' );

        expect( jar.get( 'https://example.com/auth' )).toBe( 'a=1; c=3; b=2' );
        expect( jar.get( 'https://example.com/auth/profile' )).toBe( 'a=1; c=3; b=2' );
        expect( jar.get( 'https://example.com/author' )).toBe( 'b=2' );

        expect( jar.get( 'https://example.com/app' )).toBe( 'd=4; b=2' );
        expect( jar.get( 'https://example.com/app/' )).toBe( 'd=4; b=2' );
        expect( jar.get( 'https://example.com/app/x' )).toBe( 'd=4; b=2' );
        expect( jar.get( 'https://example.com/apple' )).toBe( 'b=2' );

        expect( jar.get( 'https://example.com/api' )).toBe( 'b=2' );
        expect( jar.get( 'https://example.com/api/' )).toBe( 'e=5; b=2' );
        expect( jar.get( 'https://example.com/api/x' )).toBe( 'e=5; b=2' );
    });

    it( 'should store Set-Cookie headers from a Response and fall back to combined header safely', () =>
    {
        const headers = new Headers();

        headers.append( 'set-cookie', 'a=1; Path=/' );
        headers.append( 'set-cookie', 'b=2; Path=/' );

        jar.storeFromResponse( 'https://example.com/', headers );

        expect( jar.get( 'https://example.com/' )).toBe( 'a=1; b=2' );

        const fallbackJar = new CookieJar();
        const combinedHeaders =
            {
                getSetCookie : undefined,
                get          : ( name: string ) => name.toLowerCase() === 'set-cookie'
                    ? 'x=1; Expires=Thu, 01 Jan 2099 00:00:00 GMT; Path=/, y=2; Path=/; HttpOnly'
                    : null
            } as unknown as Headers;

        fallbackJar.storeFromResponse( 'https://example.com/', combinedHeaders );

        expect( fallbackJar.get( 'https://example.com/' )).toBe( 'x=1; y=2' );
        expect( fallbackJar.cookies()).toHaveLength( 2 );

        const bare = { getSetCookie : undefined } as unknown as Headers;

        fallbackJar.storeFromResponse( 'https://example.com/', bare );
        expect( fallbackJar.cookies()).toHaveLength( 2 );
    });

    it( 'should list stored cookies with hostOnly and without internal fields', () =>
    {
        jar.set( 'https://example.com/app', 'sid=abc; Path=/app' );

        const listed = jar.cookies();

        expect( listed ).toHaveLength( 1 );
        expect( listed[0].name ).toBe( 'sid' );
        expect( listed[0].value ).toBe( 'abc' );
        expect( listed[0].sameSite ).toBe( 'lax' );
        expect( listed[0].hostOnly ).toBe( true );
        expect( listed[0]).not.toHaveProperty( 'score' );
        expect( listed[0]).not.toHaveProperty( 'sourceSite' );
        expect( listed[0]).not.toHaveProperty( 'cleanDomain' );
        expect( listed[0]).not.toHaveProperty( 'encoded' );
        expect( listed[0]).not.toHaveProperty( 'creationTime' );
    });

    it( 'should return an empty string for invalid URLs', () =>
    {
        expect( jar.get( 'not-a-url' )).toBe( '' );
    });

    it( 'should ignore set() on an invalid URL', () =>
    {
        jar.set( 'not-a-url', 'sid=1; Path=/' );

        expect( jar.cookies()).toHaveLength( 0 );
    });

    it( 'should enforce strict Max-Age parsing and last-wins semantics for Expires and Max-Age', () =>
    {
        vi.useFakeTimers();
        vi.setSystemTime( new Date( '2025-01-01T00:00:00Z' ));

        jar.set( 'https://example.com/', 'sid=1; Path=/; HttpOnly; Max-Age=nope; Expires=Thu, 01 Jan 2099 00:00:00 GMT; Priority=High' );
        jar.set( 'https://example.com/', 'trail=1; Path=/; Max-Age=10abc' );
        jar.set( 'https://example.com/', 'flt=1; Path=/; Max-Age=1.5' );
        jar.set( 'https://example.com/', 'empty=1; Path=/; Max-Age=' );
        jar.set( 'https://example.com/', 'neg=1; Path=/; Max-Age=-5' );
        jar.set( 'https://example.com/', 'dupExp=1; Path=/; Expires=Thu, 01 Jan 2099 00:00:00 GMT; Expires=Fri, 01 Jan 2098 00:00:00 GMT' );
        jar.set( 'https://example.com/', 'dupMax=1; Path=/; Max-Age=100; Max-Age=200' );
        jar.set( 'https://example.com/', 'dupMaxZero=1; Path=/; Max-Age=100; Max-Age=0' );
        jar.set( 'https://example.com/', 'badDate=1; Path=/; Expires=not-a-date' );
        jar.set( 'https://example.com/', 'maxThenExp=1; Path=/; Max-Age=100; Expires=Thu, 01 Jan 1970 00:00:00 GMT' );
        jar.set( 'https://example.com/', 'expThenMax=1; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=100' );

        const byName = new Map( jar.cookies().map( c => [ c.name, c ]));

        expect( byName.get( 'sid' )?.httpOnly ).toBe( true );
        expect( byName.get( 'sid' )?.expires ).toBe( Date.parse( 'Thu, 01 Jan 2099 00:00:00 GMT' ));
        expect( byName.get( 'trail' )?.expires ).toBeUndefined();
        expect( byName.get( 'flt' )?.expires ).toBeUndefined();
        expect( byName.get( 'empty' )?.expires ).toBeUndefined();
        expect( byName.has( 'neg' )).toBe( false );
        expect( byName.get( 'dupExp' )?.expires ).toBe( Date.parse( 'Fri, 01 Jan 2098 00:00:00 GMT' ));
        expect( byName.get( 'dupMax' )?.expires ).toBe( Date.now() + 200_000 );
        expect( byName.has( 'dupMaxZero' )).toBe( false );
        expect( byName.get( 'badDate' )?.expires ).toBeUndefined();
        expect( byName.get( 'maxThenExp' )?.expires ).toBe( Date.now() + 100_000 );
        expect( byName.get( 'expThenMax' )?.expires ).toBe( Date.now() + 100_000 );
    });

    it( 'should filter out and prune expired cookies in both get() and cookies()', () =>
    {
        vi.useFakeTimers();
        vi.setSystemTime( new Date( '2020-01-01T00:00:00Z' ));

        jar.set( 'https://example.com/', 'sid=1; Path=/; Expires=Thu, 02 Jan 2020 00:00:00 GMT' );
        jar.set( 'https://other.com/', 'oid=1; Path=/; Expires=Thu, 02 Jan 2020 00:00:00 GMT' );

        expect( jar.get( 'https://example.com/' )).toBe( 'sid=1' );
        expect( jar.cookies()).toHaveLength( 2 );

        vi.setSystemTime( new Date( '2020-01-03T00:00:00Z' ));

        expect( jar.get( 'https://example.com/' )).toBe( '' );
        expect( jar.cookies()).toHaveLength( 0 );
    });

    it( 'should return all matching same-name cookies ordered by path length desc then creationTime asc', () =>
    {
        jar.set( 'https://www.example.com/', 'sid=root; Path=/; Domain=example.com' );
        jar.set( 'https://www.example.com/', 'sid=host; Path=/' );
        jar.set( 'https://www.example.com/app', 'sid=narrow; Path=/app' );
        jar.set( 'https://www.example.com/app/sub', 'sid=deep; Path=/app/sub' );

        expect( jar.get( 'https://www.example.com/app/sub/page' )).toBe( 'sid=deep; sid=narrow; sid=root; sid=host' );

        // Updating an existing cookie preserves its creationTime order
        jar.set( 'https://www.example.com/', 'sid=root-updated; Path=/; Domain=example.com' );

        expect( jar.get( 'https://www.example.com/' )).toBe( 'sid=root-updated; sid=host' );
    });

    it( 'should enforce secure-origin protection against setting and overwriting Secure cookies', () =>
    {
        jar.set( 'http://example.com/', 'plainSec=1; Path=/; Secure' );

        expect( jar.cookies()).toHaveLength( 0 );

        jar.set( 'https://example.com/', 'sid=secret; Path=/; Secure' );
        jar.set( 'http://example.com/', 'sid=hijack; Path=/' );
        jar.set( 'http://example.com/', 'sid=gone; Path=/; Max-Age=0' );

        expect( jar.get( 'https://example.com/' )).toBe( 'sid=secret' );

        // An already-expired Secure cookie does not block a later http cookie
        vi.useFakeTimers();
        vi.setSystemTime( new Date( '2025-01-01T00:00:00Z' ));
        jar.set( 'https://example.com/', 'temp=1; Path=/; Secure; Max-Age=10' );
        vi.setSystemTime( new Date( '2025-01-01T00:01:00Z' ));
        jar.set( 'http://example.com/', 'temp=new; Path=/' );

        expect( jar.get( 'http://example.com/' )).toBe( 'temp=new' );
    });

    it( 'should enforce __Secure- and __Host- cookie prefix rules', () =>
    {
        // __Secure- requires Secure and https:
        jar.set( 'https://example.com/', '__Secure-a=1; Path=/' );
        jar.set( 'http://example.com/', '__Secure-b=1; Path=/; Secure' );
        jar.set( 'https://example.com/', '__Secure-c=1; Path=/; Secure; Domain=example.com' );

        // __Host- requires Secure, https:, hostOnly, and Path=/
        jar.set( 'https://example.com/', '__Host-a=1; Path=/' );
        jar.set( 'http://example.com/', '__Host-b=1; Path=/; Secure' );
        jar.set( 'https://example.com/', '__Host-c=1; Path=/; Secure; Domain=example.com' );
        jar.set( 'https://example.com/', '__Host-d=1; Path=/app; Secure' );
        jar.set( 'https://example.com/', '__Host-e=1; Path=/; Secure' );
        jar.set( 'https://127.0.0.1/', '__Host-ip=1; Path=/; Secure; Domain=127.0.0.1' );

        expect( jar.get( 'https://example.com/' )).toBe( '__Secure-c=1; __Host-e=1' );
        expect( jar.get( 'https://127.0.0.1/' )).toBe( '__Host-ip=1' );
    });

    it( 'should honor a Domain attribute that already has a leading dot', () =>
    {
        jar.set( 'https://www.example.com/', 'sid=1; Path=/; Domain=.example.com' );

        expect( jar.get( 'https://example.com/' )).toBe( 'sid=1' );
        expect( jar.get( 'https://www.example.com/' )).toBe( 'sid=1' );
        expect( jar.get( 'https://other.example.com/' )).toBe( 'sid=1' );
    });

    it( 'should not send a cookie whose path does not prefix the request', () =>
    {
        jar.set( 'https://example.com/app', 'sid=1; Path=/app' );

        expect( jar.get( 'https://example.com/' )).toBe( '' );
        expect( jar.get( 'https://example.com/app/x' )).toBe( 'sid=1' );
    });

    it( 'should skip a sibling host stored under the same registrable domain', () =>
    {
        jar.set( 'https://a.example.com/', 'sid=1; Path=/' );

        expect( jar.get( 'https://b.example.com/' )).toBe( '' );
        expect( jar.get( 'https://a.example.com/' )).toBe( 'sid=1' );
    });

    it( 'should treat IPv6 hosts as their own site', () =>
    {
        jar.set( 'http://[::1]/', 'sid=1; Path=/; SameSite=Lax' );

        expect( jar.get( 'http://[::1]/' )).toBe( 'sid=1' );
        expect( jar.get( 'https://[::1]/' )).toBe( '' );
    });

    describe( 'SameSite', () =>
    {
        it( 'should default an omitted SameSite attribute to Lax', () =>
        {
            jar.set( 'https://example.com/', 'sid=abc; Path=/' );

            expect( jar.cookies()[0].sameSite ).toBe( 'lax' );
            expect( jar.get( 'https://example.com/' )).toBe( 'sid=abc' );
        });

        it( 'should parse SameSite values case-insensitively', () =>
        {
            jar.set( 'https://a.example.com/', 'strict=1; Path=/; SameSite=STRICT' );
            jar.set( 'https://a.example.com/', 'lax=1; Path=/; SameSite=Lax' );
            jar.set( 'https://a.example.com/', 'none=1; Path=/; SameSite=None; Secure' );

            const modes = jar.cookies().map( c => [ c.name, c.sameSite ]);

            expect( modes ).toEqual( expect.arrayContaining([
                [ 'strict', 'strict' ],
                [ 'lax', 'lax' ],
                [ 'none', 'none' ]
            ]));
        });

        it( 'should treat an invalid SameSite value as Lax', () =>
        {
            jar.set( 'https://example.com/', 'sid=1; Path=/; SameSite=weird' );

            expect( jar.cookies()[0].sameSite ).toBe( 'lax' );
        });

        it( 'should reject SameSite=None without Secure', () =>
        {
            jar.set( 'https://example.com/', 'sid=1; Path=/; SameSite=None' );

            expect( jar.cookies()).toHaveLength( 0 );
            expect( jar.get( 'https://example.com/' )).toBe( '' );
        });

        it( 'should store SameSite=None when Secure is present', () =>
        {
            jar.set( 'https://example.com/', 'sid=1; Path=/; SameSite=None; Secure' );

            expect( jar.cookies()[0].sameSite ).toBe( 'none' );
            expect( jar.get( 'https://example.com/' )).toBe( 'sid=1' );
        });

        it( 'should send Lax and Strict cookies on a same-site subdomain hop', () =>
        {
            jar.set( 'https://login.example.com/', 'lax=1; Path=/; Domain=example.com; SameSite=Lax; Secure' );
            jar.set( 'https://login.example.com/', 'strict=1; Path=/; Domain=example.com; SameSite=Strict; Secure' );

            expect( jar.get( 'https://app.example.com/' )).toBe( 'lax=1; strict=1' );
        });

        it( 'should omit Strict cookies when the previous redirect hop is cross-site while keeping Lax', () =>
        {
            jar.set( 'https://app.example.com/', 'lax=1; Path=/; SameSite=Lax; Secure' );
            jar.set( 'https://app.example.com/', 'strict=1; Path=/; SameSite=Strict; Secure' );

            expect( jar.get( 'https://app.example.com/home', 'https://app.example.com/login', 'https://idp.example.net/auth' )).toBe( 'lax=1' );
        });

        it( 'should send SameSite=None cookies on a same-site subdomain hop', () =>
        {
            jar.set( 'https://login.example.com/', 'sid=1; Path=/; Domain=example.com; SameSite=None; Secure' );

            expect( jar.get( 'https://app.example.com/' )).toBe( 'sid=1' );
        });

        it( 'should not send Lax cookies when the initiator is cross-site', () =>
        {
            jar.set( 'https://bank.com/', 'sid=secret; Path=/; SameSite=Lax; Secure' );

            expect( jar.get( 'https://bank.com/transfer', 'https://evil.com/' )).toBe( '' );
        });

        it( 'should not send Strict cookies when the initiator is cross-site', () =>
        {
            jar.set( 'https://bank.com/', 'sid=secret; Path=/; SameSite=Strict; Secure' );

            expect( jar.get( 'https://bank.com/transfer', 'https://evil.com/' )).toBe( '' );
        });

        it( 'should send SameSite=None; Secure cookies when the initiator is cross-site', () =>
        {
            jar.set( 'https://bank.com/', 'sid=secret; Path=/; SameSite=None; Secure' );

            expect( jar.get( 'https://bank.com/transfer', 'https://evil.com/' )).toBe( 'sid=secret' );
        });

        it( 'should not send default (Lax) cookies when the initiator is cross-site', () =>
        {
            jar.set( 'https://bank.com/', 'sid=secret; Path=/; Secure' );

            expect( jar.get( 'https://bank.com/', 'https://evil.com/' )).toBe( '' );
        });

        it( 'should send Lax cookies when the initiator is the same site', () =>
        {
            jar.set( 'https://app.example.com/', 'sid=1; Path=/; Domain=example.com; SameSite=Lax; Secure' );

            expect( jar.get( 'https://api.example.com/', 'https://app.example.com/login' )).toBe( 'sid=1' );
        });

        it( 'should treat omitted initiator as a first-party request', () =>
        {
            jar.set( 'https://bank.com/', 'sid=1; Path=/; SameSite=Lax; Secure' );

            expect( jar.get( 'https://bank.com/' )).toBe( 'sid=1' );
        });

        it( 'should not send Lax cookies across http and https of the same host', () =>
        {
            jar.set( 'http://example.com/', 'sid=1; Path=/; SameSite=Lax' );

            expect( jar.get( 'https://example.com/' )).toBe( '' );
            expect( jar.get( 'http://example.com/' )).toBe( 'sid=1' );
        });

        it( 'should not send Strict cookies across http and https of the same host', () =>
        {
            jar.set( 'http://example.com/', 'sid=1; Path=/; SameSite=Strict' );

            expect( jar.get( 'https://example.com/' )).toBe( '' );
        });

        it( 'should still omit Secure cookies on http even when SameSite is None', () =>
        {
            jar.set( 'https://example.com/', 'sid=1; Path=/; SameSite=None; Secure' );

            expect( jar.get( 'http://example.com/', 'https://evil.com/' )).toBe( '' );
        });

        it( 'should send only None cookies when Lax and None are both stored and the initiator is cross-site', () =>
        {
            jar.set( 'https://bank.com/', 'lax=1; Path=/; SameSite=Lax; Secure' );
            jar.set( 'https://bank.com/', 'none=1; Path=/; SameSite=None; Secure' );

            expect( jar.get( 'https://bank.com/', 'https://evil.com/' )).toBe( 'none=1' );
        });

        it( 'should treat localhost http and https as different sites', () =>
        {
            jar.set( 'http://localhost:3000/', 'sid=1; Path=/; SameSite=Lax' );

            expect( jar.get( 'https://localhost:3000/' )).toBe( '' );
            expect( jar.get( 'http://localhost:8080/' )).toBe( 'sid=1' );
        });

        it( 'should treat an invalid initiator as first-party', () =>
        {
            jar.set( 'https://example.com/', 'sid=1; Path=/; SameSite=Lax; Secure' );

            expect( jar.get( 'https://example.com/', 'not-a-url' )).toBe( 'sid=1' );
        });

        it( 'should ignore a SameSite=None; Secure cookie whose Domain does not match the request', () =>
        {
            jar.set( 'https://bank.com/', 'sid=1; Path=/; SameSite=None; Secure' );

            expect( jar.get( 'https://evil.com/', 'https://evil.com/' )).toBe( '' );
        });
    });
});
