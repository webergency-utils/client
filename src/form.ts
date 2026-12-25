import { stringify } from './querystring';
import { isBuffer } from './runtime';

export type EncodedBody =
    {
        body    : BodyInit | undefined
        headers : Record<string, string>
    };

function isBlobLike( value: unknown ): value is Blob
{
    return typeof Blob !== 'undefined' && value instanceof Blob;
}

function isFormData( value: unknown ): value is FormData
{
    return typeof FormData !== 'undefined' && value instanceof FormData;
}

function isURLSearchParams( value: unknown ): value is URLSearchParams
{
    return typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams;
}

function isReadableStream( value: unknown ): value is ReadableStream
{
    return typeof ReadableStream !== 'undefined' && value instanceof ReadableStream;
}

export function isAsyncIterable( value: unknown ): boolean
{
    return typeof value === 'object' && value !== null && typeof ( value as AsyncIterable<unknown> )[Symbol.asyncIterator] === 'function';
}

export function isNodeReadable( value: unknown ): boolean
{
    if( !value || typeof value !== 'object' ){ return false }

    const stream = value as { pipe? : unknown, read? : unknown, readable? : unknown, _readableState? : unknown };

    if( typeof stream.pipe !== 'function' ){ return false }

    return typeof stream.read === 'function' || stream.readable === true || stream._readableState !== undefined;
}

export function isStreamingBody( value: unknown ): boolean
{
    return isReadableStream( value ) || isNodeReadable( value ) || isAsyncIterable( value );
}

function isUrlEncoded( headers: Record<string, string> ): boolean
{
    return ( headers['content-type'] || '' ).toLowerCase().startsWith( 'application/x-www-form-urlencoded' );
}

function toBlobPart( value: Blob | Buffer | ArrayBuffer | ArrayBufferView | File ): Blob
{
    if( isBlobLike( value )){ return value }

    return new Blob([ value as BlobPart ]);
}

function appendMultipartValue( fd: FormData, key: string, value: unknown ): void
{
    if( isBlobLike( value ) || isBuffer( value ) || value instanceof ArrayBuffer || ArrayBuffer.isView( value ))
    {
        const blob = toBlobPart( value as Blob | Buffer | ArrayBuffer | ArrayBufferView );
        const filename = isBlobLike( value ) && 'name' in value ? String(( value as File ).name ) : key;

        fd.append( key, blob, filename );
    }
    else
    {
        fd.append( key, typeof value === 'string' ? value : stringifyValue( value ));
    }
}

export function encodeRequestBody( input:
{
    body?      : unknown
    form?      : Record<string, unknown> | object
    multipart? : Record<string, unknown> | object
    headers    : Record<string, string>
}): EncodedBody
{
    const headers = { ...input.headers };

    if( input.multipart )
    {
        const fd = new FormData();

        for( const [ key, value ] of Object.entries( input.multipart ))
        {
            if( value === undefined ){ continue }

            if( Array.isArray( value ))
            {
                for( const item of value )
                {
                    if( item === undefined ){ continue }

                    appendMultipartValue( fd, key, item );
                }
            }
            else
            {
                appendMultipartValue( fd, key, value );
            }
        }

        delete headers['content-type'];

        return { body : fd, headers };
    }

    if( input.form )
    {
        headers['content-type'] = 'application/x-www-form-urlencoded';

        return { body : stringify( input.form ), headers };
    }

    const body = input.body;

    if( body === undefined || body === null )
    {
        return { body : undefined, headers };
    }

    if(
        typeof body === 'string'
        || isBuffer( body )
        || isBlobLike( body )
        || isFormData( body )
        || isURLSearchParams( body )
        || isReadableStream( body )
        || isNodeReadable( body )
        || isAsyncIterable( body )
        || body instanceof ArrayBuffer
        || ArrayBuffer.isView( body )
    )
    {
        return { body : body as BodyInit, headers };
    }

    if( isUrlEncoded( headers ))
    {
        return { body : stringify( body ), headers };
    }

    if( !headers['content-type'])
    {
        headers['content-type'] = 'application/json';
    }

    return { body : JSON.stringify( body ), headers };
}

function stringifyValue( value: unknown ): string
{
    if( typeof value === 'number' || typeof value === 'boolean' ){ return String( value ) }

    if( value === null ){ return '' }

    return JSON.stringify( value );
}
