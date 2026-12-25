import { describe, it, expect, beforeEach, vi } from 'vitest';
import { applyDownloadProgress, applyUploadProgress, progressEvent } from '../src/progress';

describe( 'progress', () =>
{
    beforeEach(() =>
    {
        /* isolation */
    });

    it( 'should compute percent only when total is positive', () =>
    {
        expect( progressEvent( 5, 10 ).percent ).toBe( 50 );
        expect( progressEvent( 5, 0 ).percent ).toBeUndefined();
        expect( progressEvent( 5 ).lengthComputable ).toBe( false );
    });

    it( 'should track upload progress for strings, buffers, and typed arrays without duplicate completion events', async () =>
    {
        const seen: number[] = [];
        const onProgress = ( event: { loaded : number }) => { seen.push( event.loaded ) };

        const stringed = await applyUploadProgress( 'hello', onProgress );

        await new Response( stringed.body ).arrayBuffer();
        expect( seen ).toEqual([ 0, 5 ]);

        seen.length = 0;
        const buffered = await applyUploadProgress( Buffer.from( 'ab' ), onProgress );

        await new Response( buffered.body ).arrayBuffer();
        expect( seen ).toEqual([ 0, 2 ]);

        seen.length = 0;
        const bytes = await applyUploadProgress( new Uint8Array([ 1, 2, 3 ]), onProgress );

        await new Response( bytes.body ).arrayBuffer();
        expect( seen ).toEqual([ 0, 3 ]);

        seen.length = 0;
        const ab = await applyUploadProgress( new Uint8Array([ 9 ]).buffer, onProgress );

        await new Response( ab.body ).arrayBuffer();
        expect( seen ).toEqual([ 0, 1 ]);
    });

    it( 'should track upload progress for Blob and FormData and keep content-type', async () =>
    {
        const blobEvents: number[] = [];
        const blob = new Blob([ 'xyz' ], { type : 'text/plain' });
        const blobbed = await applyUploadProgress( blob, ( event ) => { blobEvents.push( event.loaded ) });

        await new Response( blobbed.body ).arrayBuffer();
        expect( blobbed.contentType?.startsWith( 'text/plain' )).toBe( true );
        expect( blobEvents ).toEqual([ 0, 3 ]);

        const untyped = await applyUploadProgress( new Blob([ 'z' ]), () => {});

        expect( untyped.contentType ).toBeUndefined();

        const fd = new FormData();

        fd.append( 'a', 'b' );

        const formed = await applyUploadProgress( fd, () => {});

        expect( formed.contentType ).toMatch( /^multipart\/form-data/ );
        await new Response( formed.body ).arrayBuffer();
    });

    it( 'should tap a web ReadableStream and an async iterable including ArrayBufferView chunks', async () =>
    {
        const streamEvents: number[] = [];
        const source = new ReadableStream<Uint8Array>({
            start( controller )
            {
                controller.enqueue( new TextEncoder().encode( 'hi' ));
                controller.close();
            }
        });
        const tapped = await applyUploadProgress( source, ( event ) => { streamEvents.push( event.loaded ) });

        expect( await new Response( tapped.body ).text()).toBe( 'hi' );
        expect( streamEvents.at( -1 )).toBe( 2 );

        async function* chunks()
        {
            yield 'a';
            yield new Uint8Array([ 1 ]);
            yield new ArrayBuffer( 1 );
            yield new DataView( new Uint8Array([ 9, 8, 7 ]).buffer, 1, 2 );
        }

        const iterableEvents: number[] = [];
        const iterated = await applyUploadProgress(
            chunks() as unknown as BodyInit,
            ( event ) => { iterableEvents.push( event.loaded ) }
        );

        expect( await new Response( iterated.body ).arrayBuffer()).toHaveProperty( 'byteLength', 5 );
        expect( iterableEvents.at( -1 )).toBe( 5 );
    });

    it( 'should close the async iterator when the upload stream is canceled', async () =>
    {
        let returned = false;
        const customIterable: AsyncIterable<string> =
        {
            [Symbol.asyncIterator]()
            {
                return {
                    async next()
                    {
                        return { value : 'chunk', done : false };
                    },
                    async return()
                    {
                        returned = true;

                        return { value : undefined, done : true };
                    }
                };
            }
        };

        const tracked = await applyUploadProgress( customIterable as unknown as BodyInit, () => {});
        const reader = ( tracked.body as ReadableStream<Uint8Array> ).getReader();

        await reader.read();
        await reader.cancel( 'abort' );
        expect( returned ).toBe( true );

        const bareIterable: AsyncIterable<string> =
        {
            [Symbol.asyncIterator]()
            {
                return {
                    async next()
                    {
                        return { value : 'chunk', done : false };
                    }
                };
            }
        };

        const bareTracked = await applyUploadProgress( bareIterable as unknown as BodyInit, () => {});
        const bareReader = ( bareTracked.body as ReadableStream<Uint8Array> ).getReader();

        await bareReader.read();
        await bareReader.cancel( 'abort' );
    });

    it( 'should pass through unknown upload bodies', async () =>
    {
        const result = await applyUploadProgress( 1 as unknown as BodyInit, () => {});

        expect( result.body ).toBe( 1 );
    });

    it( 'should report download progress and handle an empty body', async () =>
    {
        const events: Array<{ loaded : number, total? : number }> = [];
        const response = applyDownloadProgress(
            new Response( 'hello', { headers : { 'content-length' : '5' } }),
            ( event ) => { events.push({ loaded : event.loaded, total : event.total }) }
        );

        expect( await response.text()).toBe( 'hello' );
        expect( events ).toEqual([
            { loaded : 0, total : 5 },
            { loaded : 5, total : 5 }
        ]);

        const emptyEvents: number[] = [];
        const empty = applyDownloadProgress(
            new Response( null ),
            ( event ) => { emptyEvents.push( event.loaded ) }
        );

        expect( empty.body ).toBeNull();
        expect( emptyEvents ).toEqual([ 0 ]);

        const noLength: number[] = [];
        const plain = applyDownloadProgress( new Response( 'ab' ), ( event ) => { noLength.push( event.loaded ) });

        expect( await plain.text()).toBe( 'ab' );
        expect( noLength.at( -1 )).toBe( 2 );
    });

    it( 'should track upload progress for DataView, Int32Array, and URLSearchParams', async () =>
    {
        const seen: number[] = [];
        const onProgress = ( event: { loaded : number }) => { seen.push( event.loaded ) };

        const view = new DataView( new Uint8Array([ 1, 2, 3, 4 ]).buffer, 1, 2 );
        const viewed = await applyUploadProgress( view, onProgress );

        expect( await new Response( viewed.body ).arrayBuffer()).toHaveProperty( 'byteLength', 2 );
        expect( seen ).toEqual([ 0, 2 ]);

        seen.length = 0;
        const ints = new Int32Array([ 10, 20 ]);
        const inted = await applyUploadProgress( ints, onProgress );

        expect( await new Response( inted.body ).arrayBuffer()).toHaveProperty( 'byteLength', 8 );
        expect( seen ).toEqual([ 0, 8 ]);

        seen.length = 0;
        const params = new URLSearchParams({ a : '1', b : 'hello world' });
        const expected = params.toString();
        const encoded = await applyUploadProgress( params, onProgress );

        expect( encoded.contentType ).toBe( 'application/x-www-form-urlencoded;charset=UTF-8' );
        expect( await new Response( encoded.body ).text()).toBe( expected );
        expect( seen ).toEqual([ 0, expected.length ]);
    });

    it( 'should stream Blob without buffering via arrayBuffer and fall back when stream is missing', async () =>
    {
        const blobEvents: Array<{ loaded : number, total? : number }> = [];
        const blob = new Blob([ 'xyz' ], { type : 'text/plain' });
        const arrayBufferSpy = vi.spyOn( blob, 'arrayBuffer' );
        const blobbed = await applyUploadProgress( blob, ( event ) => { blobEvents.push({ loaded : event.loaded, total : event.total }) });

        expect( await new Response( blobbed.body ).text()).toBe( 'xyz' );
        expect( arrayBufferSpy ).not.toHaveBeenCalled();
        expect( blobbed.contentType?.startsWith( 'text/plain' )).toBe( true );
        expect( blobEvents ).toEqual([
            { loaded : 0, total : 3 },
            { loaded : 3, total : 3 }
        ]);

        const fallbackEvents: number[] = [];
        const noStreamBlob = new Blob([ 'ab' ], { type : 'application/octet-stream' });

        Object.defineProperty( noStreamBlob, 'stream', { value : undefined });

        const fallback = await applyUploadProgress( noStreamBlob, ( event ) => { fallbackEvents.push( event.loaded ) });

        expect( await new Response( fallback.body ).text()).toBe( 'ab' );
        expect( fallback.contentType ).toBe( 'application/octet-stream' );
        expect( fallbackEvents ).toEqual([ 0, 2 ]);
    });

    it( 'should track upload progress for FormData and keep content-type', async () =>
    {
        const fd = new FormData();

        fd.append( 'a', 'b' );

        const events: Array<{ loaded : number, total? : number }> = [];
        const formed = await applyUploadProgress( fd, ( event ) => { events.push({ loaded : event.loaded, total : event.total }) });

        expect( formed.contentType ).toMatch( /^multipart\/form-data/ );
        const bytes = await new Response( formed.body ).arrayBuffer();

        expect( events[0]).toEqual({ loaded : 0, total : bytes.byteLength });
        expect( events.at( -1 )).toEqual({ loaded : bytes.byteLength, total : bytes.byteLength });

        const originalBlob = Response.prototype.blob;
        const blobSpy = vi.spyOn( Response.prototype, 'blob' ).mockImplementationOnce( async function( this: Response )
        {
            const b = await originalBlob.call( this );

            Object.defineProperty( b, 'stream', { value : undefined });

            return b;
        });

        const fallbackEvents: number[] = [];
        const fallbackForm = await applyUploadProgress( fd, ( event ) => { fallbackEvents.push( event.loaded ) });
        const fallbackBytes = await new Response( fallbackForm.body ).arrayBuffer();

        expect( fallbackForm.contentType ).toMatch( /^multipart\/form-data/ );
        expect( fallbackEvents ).toEqual([ 0, fallbackBytes.byteLength ]);
        blobSpy.mockRestore();
    });

    it( 'should safely compute chunk byte length in tapWebStream for strings and missing byteLength', async () =>
    {
        const events: number[] = [];
        const source = new ReadableStream<unknown>({
            start( controller )
            {
                controller.enqueue( 'é' );
                controller.enqueue( undefined );
                controller.enqueue( new Uint8Array([ 1, 2 ]));
                controller.close();
            }
        });
        const tapped = await applyUploadProgress( source as BodyInit, ( event ) => { events.push( event.loaded ) });
        const reader = ( tapped.body as ReadableStream<unknown> ).getReader();

        while( !( await reader.read()).done )
        {
            /* drain */
        }

        expect( events ).toEqual([ 0, 2, 2, 4, 4 ]);
    });

    it( 'should cancel a tapped download stream', async () =>
    {
        const source = new ReadableStream<Uint8Array>({
            start( controller )
            {
                controller.enqueue( new TextEncoder().encode( 'keep' ));
            }
        });
        const response = applyDownloadProgress( new Response( source ), () => {});
        const reader = response.body!.getReader();

        await reader.read();
        await reader.cancel( 'stop' );
    });

    it( 'should return response directly for null-body statuses without throwing', () =>
    {
        for( const status of [ 204, 205, 304 ])
        {
            const events: Array<{ loaded : number, total? : number }> = [];
            const source = new Response( null, { status });
            const result = applyDownloadProgress( source, ( event ) => { events.push({ loaded : event.loaded, total : event.total }) });

            expect( result ).toBe( source );
            expect( events ).toEqual([ { loaded : 0, total : 0 } ]);
        }

        const events101: Array<{ loaded : number, total? : number }> = [];
        const switching = {
            status  : 101,
            body    : new ReadableStream<Uint8Array>(),
            headers : new Headers()
        } as unknown as Response;
        const result101 = applyDownloadProgress( switching, ( event ) => { events101.push({ loaded : event.loaded, total : event.total }) });

        expect( result101 ).toBe( switching );
        expect( events101 ).toEqual([ { loaded : 0, total : 0 } ]);
    });

    it( 'should ignore content-length when content-encoding is present and not identity', async () =>
    {
        const events: Array<{ loaded : number, total? : number, lengthComputable : boolean }> = [];
        const encoded = applyDownloadProgress(
            new Response( 'hello', { headers : { 'content-length' : '2', 'content-encoding' : ' gzip ' } }),
            ( event ) => { events.push({ loaded : event.loaded, total : event.total, lengthComputable : event.lengthComputable }) }
        );

        expect( await encoded.text()).toBe( 'hello' );
        expect( events ).toEqual([
            { loaded : 0, total : undefined, lengthComputable : false },
            { loaded : 5, total : undefined, lengthComputable : false },
            { loaded : 5, total : 5, lengthComputable : true }
        ]);

        const identityEvents: Array<{ loaded : number, total? : number }> = [];
        const identity = applyDownloadProgress(
            new Response( 'hello', { headers : { 'content-length' : '5', 'content-encoding' : 'identity' } }),
            ( event ) => { identityEvents.push({ loaded : event.loaded, total : event.total }) }
        );

        expect( await identity.text()).toBe( 'hello' );
        expect( identityEvents ).toEqual([
            { loaded : 0, total : 5 },
            { loaded : 5, total : 5 }
        ]);
    });

    it( 'should preserve response.url on wrapped download responses', async () =>
    {
        const source = new Response( 'hello', { headers : { 'content-length' : '5' } });

        Object.defineProperty( source, 'url', { value : 'https://example.com/data' });

        const wrapped = applyDownloadProgress( source, () => {});

        expect( wrapped.url ).toBe( 'https://example.com/data' );
        expect( await wrapped.text()).toBe( 'hello' );
    });
});
