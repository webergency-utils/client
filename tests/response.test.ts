import { describe, it, expect, beforeEach } from 'vitest';
import ClientResponse from '../src/response';

describe( 'ClientResponse', () =>
{
    beforeEach(() =>
    {
        /* isolation */
    });

    it( 'should parse JSON and text from cached bytes', async () =>
    {
        const res = new ClientResponse( new Response( '{"a":1}', {
            status  : 200,
            headers : { 'content-type' : 'application/json' }
        }));

        expect( await res.json()).toEqual({ a : 1 });
        expect( await res.text()).toBe( '{"a":1}' );
    });

    it( 'should share the in-flight arrayBuffer read across concurrent body calls', async () =>
    {
        const res = new ClientResponse( new Response( '{"a":1}', {
            status  : 200,
            headers : { 'content-type' : 'application/json' }
        }));

        const [ json, text, buf ] = await Promise.all([ res.json(), res.text(), res.buffer() ]);

        expect( json ).toEqual({ a : 1 });
        expect( text ).toBe( '{"a":1}' );
        expect( new TextDecoder().decode( buf )).toBe( '{"a":1}' );
    });

    it( 'should return undefined for empty JSON bodies', async () =>
    {
        const res = new ClientResponse( new Response( '', { status : 200 }));

        expect( await res.json()).toBeUndefined();
    });

    it( 'should return a Uint8Array from buffer()', async () =>
    {
        const res = new ClientResponse( new Response( 'hi' ));
        const bytes = await res.buffer();

        expect( bytes ).toBeInstanceOf( Uint8Array );
        expect( new TextDecoder().decode( bytes )).toBe( 'hi' );
    });

    it( 'should expose a web ReadableStream from stream()', async () =>
    {
        const res = new ClientResponse( new Response( 'hi' ));
        const stream = res.stream();

        expect( stream ).toBeInstanceOf( ReadableStream );

        const text = await new Response( stream ).text();

        expect( text ).toBe( 'hi' );
    });

    it( 'should stream from the cached buffer after a body read', async () =>
    {
        const res = new ClientResponse( new Response( 'cached' ));

        await res.text();

        const text = await new Response( res.stream()).text();

        expect( text ).toBe( 'cached' );
    });

    it( 'should set data when json() is called', async () =>
    {
        const res = new ClientResponse( new Response( '{"a":1}', {
            status  : 200,
            headers : { 'content-type' : 'application/json' }
        }));

        expect( res.data ).toBeUndefined();
        expect( await res.json()).toEqual({ a : 1 });
        expect( res.data ).toEqual({ a : 1 });
        expect( await res.json()).toBe( res.data );
    });

    it( 'should leave data undefined for an empty JSON body after json()', async () =>
    {
        const res = new ClientResponse( new Response( '', { status : 200 }));

        expect( await res.json()).toBeUndefined();
        expect( res.data ).toBeUndefined();
    });

    it( 'should return a closed empty stream when the Response has no body', async () =>
    {
        const res = new ClientResponse( new Response( null ));
        const stream = res.stream();

        expect( stream ).toBeInstanceOf( ReadableStream );
        expect( await new Response( stream ).text()).toBe( '' );
    });

    it( 'should support typed ClientResponse<T> and json<U>() overrides', async () =>
    {
        const res = new ClientResponse<{ id : number }>( new Response( '{"id":42}', {
            status  : 200,
            headers : { 'content-type' : 'application/json' }
        }));

        const data = await res.json();

        expect( data.id ).toBe( 42 );
        expect( res.data?.id ).toBe( 42 );

        const narrowed = await res.json<{ id : number }>();

        expect( narrowed.id ).toBe( 42 );
    });

    it( 'should stream from the in-flight bytes promise when a read is already in progress', async () =>
    {
        const res = new ClientResponse( new Response( 'concurrent' ));

        const textPromise = res.text();
        const stream = res.stream();
        const [ text, streamed ] = await Promise.all([
            textPromise,
            new Response( stream ).text()
        ]);

        expect( text ).toBe( 'concurrent' );
        expect( streamed ).toBe( 'concurrent' );
    });

    it( 'should expose the raw Response', () =>
    {
        const raw = new Response( 'x' );
        const res = new ClientResponse( raw );

        expect( res.raw ).toBe( raw );
    });
});
