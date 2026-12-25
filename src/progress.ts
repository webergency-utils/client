export type ProgressEvent =
    {
        loaded           : number
        total            : number | undefined
        lengthComputable : boolean
        percent          : number | undefined
    };

export type ProgressHandler = ( event: ProgressEvent ) => void;

const CHUNK = 64 * 1024;
const TEXT_ENCODER = new TextEncoder();
const NULL_BODY_STATUSES = new Set([ 101, 204, 205, 304 ]);

function mediaType( type: string ): string | undefined
{
    return type || undefined;
}

export function progressEvent( loaded: number, total?: number ): ProgressEvent
{
    return {
        loaded,
        total,
        lengthComputable : total !== undefined && total >= 0,
        percent          : total ? Math.min( 100, ( loaded / total ) * 100 ) : undefined
    };
}

function toUint8Array( value: ArrayBuffer | ArrayBufferView | Uint8Array | Buffer ): Uint8Array
{
    if( value instanceof Uint8Array ){ return value }

    if( ArrayBuffer.isView( value ))
    {
        return new Uint8Array( value.buffer, value.byteOffset, value.byteLength );
    }

    return new Uint8Array( value );
}

function streamFromBytes( bytes: Uint8Array, onProgress: ProgressHandler ): ReadableStream<Uint8Array>
{
    let offset = 0;

    return new ReadableStream({
        start()
        {
            onProgress( progressEvent( 0, bytes.byteLength ));
        },
        pull( controller )
        {
            if( offset >= bytes.byteLength )
            {
                controller.close();

                return;
            }

            const end = Math.min( offset + CHUNK, bytes.byteLength );

            controller.enqueue( bytes.subarray( offset, end ));
            offset = end;
            onProgress( progressEvent( offset, bytes.byteLength ));
        }
    });
}

function tapWebStream( stream: ReadableStream<Uint8Array>, onProgress: ProgressHandler, total?: number ): ReadableStream<Uint8Array>
{
    let loaded = 0;
    const reader = stream.getReader();

    onProgress( progressEvent( 0, total ));

    return new ReadableStream({
        async pull( controller )
        {
            const { value, done } = await reader.read();

            if( done )
            {
                if( total === undefined )
                {
                    onProgress( progressEvent( loaded, loaded ));
                }

                controller.close();

                return;
            }

            const chunk: unknown = value;
            const byteLength = typeof chunk === 'string'
                ? TEXT_ENCODER.encode( chunk ).byteLength
                : (( chunk as { byteLength? : number } | undefined )?.byteLength ?? 0 );

            loaded += byteLength;
            onProgress( progressEvent( loaded, total ));
            controller.enqueue( value );
        },
        cancel( reason )
        {
            return reader.cancel( reason );
        }
    });
}

async function tapAsyncIterable( iterable: AsyncIterable<unknown>, onProgress: ProgressHandler ): Promise<ReadableStream<Uint8Array>>
{
    const iterator = iterable[Symbol.asyncIterator]();
    let loaded = 0;

    onProgress( progressEvent( 0 ));

    return new ReadableStream({
        async pull( controller )
        {
            const { value, done } = await iterator.next();

            if( done )
            {
                onProgress( progressEvent( loaded, loaded ));
                controller.close();

                return;
            }

            const chunk = typeof value === 'string' ? TEXT_ENCODER.encode( value ) : toUint8Array( value as ArrayBuffer | ArrayBufferView );
            loaded += chunk.byteLength;
            onProgress( progressEvent( loaded ));
            controller.enqueue( chunk );
        },
        async cancel( reason )
        {
            if( typeof iterator.return === 'function' )
            {
                await iterator.return( reason );
            }
        }
    });
}

export async function applyUploadProgress( body: BodyInit, onProgress: ProgressHandler ): Promise<{ body : BodyInit, contentType? : string }>
{
    if( typeof body === 'string' )
    {
        return { body : streamFromBytes( TEXT_ENCODER.encode( body ), onProgress ) };
    }

    if( ArrayBuffer.isView( body ))
    {
        return { body : streamFromBytes( toUint8Array( body ), onProgress ) };
    }

    if( body instanceof ArrayBuffer )
    {
        return { body : streamFromBytes( new Uint8Array( body ), onProgress ) };
    }

    if( typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams )
    {
        return {
            body        : streamFromBytes( TEXT_ENCODER.encode( body.toString()), onProgress ),
            contentType : 'application/x-www-form-urlencoded;charset=UTF-8'
        };
    }

    if( typeof Blob !== 'undefined' && body instanceof Blob )
    {
        const stream = typeof body.stream === 'function'
            ? tapWebStream( body.stream() as ReadableStream<Uint8Array>, onProgress, body.size )
            : streamFromBytes( new Uint8Array( await body.arrayBuffer()), onProgress );

        return { body : stream, contentType : mediaType( body.type ) };
    }

    if( typeof FormData !== 'undefined' && body instanceof FormData )
    {
        const blob = await new Response( body ).blob();
        const stream = typeof blob.stream === 'function'
            ? tapWebStream( blob.stream() as ReadableStream<Uint8Array>, onProgress, blob.size )
            : streamFromBytes( new Uint8Array( await blob.arrayBuffer()), onProgress );

        return { body : stream, contentType : mediaType( blob.type ) };
    }

    if( typeof ReadableStream !== 'undefined' && body instanceof ReadableStream )
    {
        return { body : tapWebStream( body as ReadableStream<Uint8Array>, onProgress ) };
    }

    if( body && typeof ( body as unknown as { [Symbol.asyncIterator]? : unknown })[Symbol.asyncIterator] === 'function' )
    {
        return { body : await tapAsyncIterable( body as unknown as AsyncIterable<unknown>, onProgress ) };
    }

    return { body };
}

export function applyDownloadProgress( response: Response, onProgress: ProgressHandler ): Response
{
    const body = response.body;

    if( !body || NULL_BODY_STATUSES.has( response.status ))
    {
        onProgress( progressEvent( 0, 0 ));

        return response;
    }

    const encoding = response.headers.get( 'content-encoding' )?.trim().toLowerCase();
    const hasEncoding = !!encoding && encoding !== 'identity';
    const raw = response.headers.get( 'content-length' );
    const total = !hasEncoding && raw && /^\d+$/.test( raw ) ? Number( raw ) : undefined;

    const wrapped = new Response( tapWebStream( body, onProgress, total ), {
        status     : response.status,
        statusText : response.statusText,
        headers    : response.headers
    });

    if( response.url ){ Object.defineProperty( wrapped, 'url', { value : response.url }) }

    return wrapped;
}
