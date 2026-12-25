import type CancelToken from './cancel-token';
import CookieJar from './cookie-jar';
import HttpError from './error';
import { encodeRequestBody, isStreamingBody } from './form';
import { applyDownloadProgress, applyUploadProgress, type ProgressHandler } from './progress';
import { stringify } from './querystring';
import ClientResponse from './response';
import { computeRetryDelay, normalizeRetry, shouldRetry, type RetryOptions } from './retry';

export { default as CancelToken } from './cancel-token';
export { default as CookieJar } from './cookie-jar';
export { default as HttpError } from './error';
export { default as ClientResponse } from './response';
export { default as Querystring, stringify, parse, parseCookies } from './querystring';
export type { QueryParseOptions, QueryType } from './querystring';
export type { CookieRecord, SameSite } from './cookie-jar';
export type { HttpErrorCode } from './error';
export type { RetryDelay, RetryOptions } from './retry';
export type { CancelTokenSource } from './cancel-token';
export type { ProgressEvent, ProgressHandler } from './progress';

export type ClientHeaders = HeadersInit | Record<string, string | string[] | null | undefined>;

export type BeforeRequestHook = ( request: Request, options: RequestOptions ) => Request | void | Promise<Request | void>;
export type AfterResponseHook = ( request: Request, response: Response, options: RequestOptions ) => Response | void | Promise<Response | void>;
export type BeforeRetryHook = ( request: Request, error: HttpError | undefined, attempt: number, response?: Response ) => void | Promise<void>;
export type BeforeErrorHook = ( error: HttpError ) => HttpError | void | Promise<HttpError | void>;
export type BeforeRedirectHook = ( request: Request, response: Response, url: string, options: RequestOptions ) => string | Request | void | Promise<string | Request | void>;

export type ClientHooks =
    {
        beforeRequest?  : BeforeRequestHook[]
        afterResponse?  : AfterResponseHook[]
        beforeRetry?    : BeforeRetryHook[]
        beforeError?    : BeforeErrorHook[]
        beforeRedirect? : BeforeRedirectHook[]
    };

export type FetchInit =
    {
        cache?          : RequestCache
        credentials?    : RequestCredentials
        integrity?      : string
        keepalive?      : boolean
        mode?           : RequestMode
        referrer?       : string
        referrerPolicy? : ReferrerPolicy
        duplex?         : 'half'
        priority?       : RequestPriority
    };

export type ResponseType = 'json' | 'stream';

export type ClientOptions = FetchInit &
{
    webroot?            : string
    baseURL?            : string
    headers?            : ClientHeaders
    timeout?            : number
    retry?              : number | RetryOptions
    hooks?              : ClientHooks
    throwHttpError?     : boolean
    validateStatus?     : ( status: number ) => boolean
    cookieJar?          : boolean | CookieJar
    fetch?              : typeof fetch
    maxRedirects?       : number
    redirect?           : RequestRedirect
    signal?             : AbortSignal
    cancelToken?        : CancelToken
    responseType?       : ResponseType
    onUploadProgress?   : ProgressHandler
    onDownloadProgress? : ProgressHandler
};

export type RequestOptions = ClientOptions &
{
    query?     : unknown
    body?      : unknown
    form?      : Record<string, unknown> | object
    multipart? : Record<string, unknown> | object
};

export type ClientPromise<T = unknown> = Promise<ClientResponse<T>> &
{
    json   : <U = T>() => Promise<U>
    text   : () => Promise<string>
    buffer : () => Promise<Uint8Array>
    stream : () => Promise<ReadableStream<Uint8Array>>
};

const REDIRECT_STATUS = new Set([ 301, 302, 303, 307, 308 ]);
const DEFAULT_MAX_REDIRECTS = 20;
const SENSITIVE_HEADERS = [ 'authorization', 'proxy-authorization', 'cookie' ];
const BODY_HEADERS = [ 'content-type', 'content-length', 'transfer-encoding', 'content-encoding', 'content-language', 'content-location' ];
const NOOP = () => {};

type RequestCtorInit = RequestInit &
{
    duplex?   : 'half'
    priority? : RequestPriority
};

type ParsedWebroot =
    {
        key      : string
        base     : string
        origin   : string
        protocol : string
    };

type DispatchFlag =
    {
        skipAutoJson : boolean
    };

type ComposedSignal =
    {
        signal?        : AbortSignal
        timeoutSignal? : AbortSignal
        cancelSignal?  : AbortSignal
        userSignal?    : AbortSignal
        // Retain the Request while the timeout timer is active (Node 20 undici GC workaround for derived Request.signal).
        request?       : Request
        cleanup        : () => void
    };

function wrap<T = unknown>( promise: Promise<ClientResponse<T>>, flag: DispatchFlag ): ClientPromise<T>
{
    const p = promise as ClientPromise<T>;

    p.json = <U = T>(): Promise<U> => promise.then( r => r.json<U>());
    p.text = () => promise.then( r => r.text());
    p.buffer = () => promise.then( r => r.buffer());
    p.stream = () =>
    {
        flag.skipAutoJson = true;

        return promise.then( r => r.stream());
    };

    return p;
}

function applyHeaders( target: Record<string, string>, headers?: ClientHeaders ): void
{
    if( !headers ){ return }

    if( headers instanceof Headers )
    {
        headers.forEach(( value, key ) => { target[key.toLowerCase()] = value });

        return;
    }

    if( Array.isArray( headers ))
    {
        for( const [ key, value ] of headers )
        {
            target[String( key ).toLowerCase()] = String( value );
        }

        return;
    }

    for( const [ key, value ] of Object.entries( headers ))
    {
        if( value === undefined ){ continue }

        const lower = key.toLowerCase();

        if( value === null )
        {
            delete target[lower];
            continue;
        }

        target[lower] = Array.isArray( value ) ? value.join( ', ' ) : String( value );
    }
}

function lowercaseHeaders( headers?: ClientHeaders ): Record<string, string>
{
    const out: Record<string, string> = {};

    applyHeaders( out, headers );

    return out;
}

const EMPTY_HOOKS: Required<ClientHooks> =
{
    beforeRequest  : [],
    afterResponse  : [],
    beforeRetry    : [],
    beforeError    : [],
    beforeRedirect : []
};

function mergeHeaders( base?: ClientHeaders, extra?: ClientHeaders ): Record<string, string>
{
    const out = lowercaseHeaders( base );

    applyHeaders( out, extra );

    return out;
}

function mergeHooks( base?: ClientHooks, extra?: ClientHooks ): Required<ClientHooks>
{
    if( !base && !extra ){ return EMPTY_HOOKS }

    return {
        beforeRequest  : [ ...( base?.beforeRequest ?? []), ...( extra?.beforeRequest ?? []) ],
        afterResponse  : [ ...( base?.afterResponse ?? []), ...( extra?.afterResponse ?? []) ],
        beforeRetry    : [ ...( base?.beforeRetry ?? []), ...( extra?.beforeRetry ?? []) ],
        beforeError    : [ ...( base?.beforeError ?? []), ...( extra?.beforeError ?? []) ],
        beforeRedirect : [ ...( base?.beforeRedirect ?? []), ...( extra?.beforeRedirect ?? []) ]
    };
}

function resolveWebroot( options: ClientOptions ): string | undefined
{
    return options.webroot ?? options.baseURL;
}

function parseWebroot( webroot: string ): ParsedWebroot
{
    const queryIndex = webroot.indexOf( '?' );
    const hashIndex = webroot.indexOf( '#' );
    let cut = -1;

    if( queryIndex !== -1 && hashIndex !== -1 )
    {
        cut = Math.min( queryIndex, hashIndex );
    }
    else if( queryIndex !== -1 )
    {
        cut = queryIndex;
    }
    else if( hashIndex !== -1 )
    {
        cut = hashIndex;
    }

    let trimmed = cut === -1 ? webroot : webroot.slice( 0, cut );

    while( trimmed.endsWith( '/' ))
    {
        trimmed = trimmed.slice( 0, -1 );
    }

    const base = trimmed + '/';
    const parsed = new URL( base );

    return { key : webroot, base, origin : parsed.origin, protocol : parsed.protocol };
}

function resolveParsedUrl( parsed: ParsedWebroot, path: string ): string
{
    const resolved = new URL( path.replace( /^[/\\]+/, '' ), parsed.base );

    if( resolved.origin !== parsed.origin )
    {
        throw new TypeError( `Resolved URL origin mismatch: ${resolved.origin}` );
    }

    if( parsed.origin === 'null' && resolved.protocol !== parsed.protocol )
    {
        throw new TypeError( `Resolved URL protocol mismatch: ${resolved.protocol}` );
    }

    return resolved.toString();
}

export function resolveUrl( webroot: string | undefined, path: string ): string
{
    if( /^https?:\/\//i.test( path )){ return path }

    if( !webroot ){ return path }

    return resolveParsedUrl( parseWebroot( webroot ), path );
}

function resolveJar( value: boolean | CookieJar | undefined, inherited?: CookieJar ): CookieJar | undefined
{
    if( value instanceof CookieJar ){ return value }

    if( value === true ){ return inherited ?? new CookieJar() }

    if( value === false ){ return undefined }

    return inherited;
}

function pick<T>( request: T | undefined, instance: T | undefined, fallback: T ): T
{
    if( request !== undefined ){ return request }

    if( instance !== undefined ){ return instance }

    return fallback;
}

function composeSignal( user?: AbortSignal, timeout?: number, cancel?: AbortSignal ): ComposedSignal
{
    if( !user && !timeout && !cancel ){ return { cleanup : NOOP } }

    const timeoutController = timeout ? new AbortController() : undefined;
    const timeoutSignal = timeoutController?.signal;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const removers: Array<() => void> = [];

    const cleanup = () =>
    {
        if( timeoutTimer !== undefined )
        {
            clearTimeout( timeoutTimer );
            timeoutTimer = undefined;
        }

        for( const remove of removers )
        {
            remove();
        }

        removers.length = 0;
        composed.request = undefined;
    };

    const composed: ComposedSignal = { timeoutSignal, cancelSignal : cancel, userSignal : user, cleanup };

    if( timeoutController )
    {
        timeoutTimer = setTimeout(() =>
        {
            void composed.request;
            timeoutController.abort( Object.assign( new Error( 'Request timed out' ), { name : 'TimeoutError' }));
        }, timeout );
    }

    const signals = [ user, timeoutSignal, cancel ].filter(( value ): value is AbortSignal => Boolean( value ));

    if( signals.length > 1 && typeof AbortSignal.any === 'function' )
    {
        composed.signal = AbortSignal.any( signals );

        return composed;
    }

    if( signals.length > 1 )
    {
        const controller = new AbortController();

        for( const sig of signals )
        {
            if( sig.aborted )
            {
                controller.abort( sig.reason );
                break;
            }

            const onAbort = () => controller.abort( sig.reason );

            sig.addEventListener( 'abort', onAbort, { once : true });
            removers.push(() => sig.removeEventListener( 'abort', onAbort ));
        }

        composed.signal = controller.signal;

        return composed;
    }

    composed.signal = signals[0];

    return composed;
}

function withSignal<T>( promise: Promise<T>, signal?: AbortSignal ): Promise<T>
{
    if( !signal ){ return promise }

    if( signal.aborted ){ return Promise.reject( signal.reason ) }

    return new Promise<T>(( resolve, reject ) =>
    {
        const onAbort = () => reject( signal.reason );

        signal.addEventListener( 'abort', onAbort, { once : true });
        promise.then(
            value =>
            {
                signal.removeEventListener( 'abort', onAbort );
                resolve( value );
            },
            error =>
            {
                signal.removeEventListener( 'abort', onAbort );
                reject( error );
            }
        );
    });
}

function abortError( cause: unknown, timeoutSignal?: AbortSignal, cancelSignal?: AbortSignal, userSignal?: AbortSignal ): HttpError
{
    if( timeoutSignal?.aborted || ( cause instanceof Error && cause.name === 'TimeoutError' ))
    {
        return new HttpError( 'Request timed out', { code : 'TIMEOUT', cause });
    }

    if( cancelSignal?.aborted || userSignal?.aborted || ( cause instanceof Error && cause.name === 'AbortError' ))
    {
        const rawReason = cancelSignal?.aborted ? cancelSignal.reason : userSignal?.reason;
        let reason: string | undefined;

        if( typeof rawReason === 'string' )
        {
            reason = rawReason;
        }
        else if( rawReason instanceof Error && rawReason.name !== 'AbortError' && rawReason.message )
        {
            reason = rawReason.message;
        }

        return new HttpError( reason || 'Request canceled', { code : 'CANCELED', cause });
    }

    return new HttpError( 'Network request failed', { code : 'NETWORK', cause });
}

async function runBeforeError( error: HttpError, hooks: BeforeErrorHook[]): Promise<HttpError>
{
    let current = error;

    for( const hook of hooks )
    {
        const next = await hook( current );

        if( next instanceof HttpError ){ current = next }
    }

    return current;
}

function isJsonContentType( headers: Headers ): boolean
{
    const type = ( headers.get( 'content-type' ) ?? '' ).split( ';' )[0].trim().toLowerCase();

    return type === 'application/json' || type.endsWith( '+json' );
}

function shouldParseJson( options: RequestOptions, response: Response ): boolean
{
    if( options.responseType === 'stream' ){ return false }

    if( options.responseType === 'json' ){ return true }

    return isJsonContentType( response.headers );
}

function statusAllowed( status: number, options: RequestOptions ): boolean
{
    if( options.validateStatus ){ return options.validateStatus( status ) }

    if( options.throwHttpError === false ){ return true }

    return status >= 200 && status < 300;
}

async function readErrorBody( response: Response ): Promise<unknown>
{
    const clone = response.clone();
    const text = await clone.text();

    if( !text ){ return undefined }

    try
    {
        return JSON.parse( text );
    }
    catch
    {
        return text;
    }
}

function sleep( ms: number, userSignal?: AbortSignal, cancelSignal?: AbortSignal ): Promise<void>
{
    const { signal, cleanup } = composeSignal( userSignal, undefined, cancelSignal );

    if( signal?.aborted )
    {
        cleanup();

        return Promise.reject( abortError( signal.reason, undefined, cancelSignal, userSignal ));
    }

    return new Promise(( resolve, reject ) =>
    {
        const onAbort = () =>
        {
            clearTimeout( timer );
            cleanup();
            reject( abortError( signal?.reason, undefined, cancelSignal, userSignal ));
        };

        const timer = setTimeout(() =>
        {
            signal?.removeEventListener( 'abort', onAbort );
            cleanup();
            resolve();
        }, ms );

        signal?.addEventListener( 'abort', onAbort, { once : true });
    });
}

async function retrySleep( ms: number, hooks: BeforeErrorHook[], userSignal?: AbortSignal, cancelSignal?: AbortSignal ): Promise<void>
{
    try
    {
        await sleep( ms, userSignal, cancelSignal );
    }
    catch( error )
    {
        throw await runBeforeError( error as HttpError, hooks );
    }
}

function followManually( jar: CookieJar | undefined, options: RequestOptions ): boolean
{
    if( options.redirect === 'manual' || options.redirect === 'error' ){ return false }

    if( jar ){ return true }

    if( options.hooks?.beforeRedirect?.length ){ return true }

    if( options.maxRedirects !== undefined ){ return true }

    return false;
}

function redirectMethod( method: string, status: number ): { method : string, dropBody : boolean }
{
    if( status === 303 ){ return { method : 'GET', dropBody : true } }

    if(( status === 301 || status === 302 ) && method !== 'GET' && method !== 'HEAD' )
    {
        return { method : 'GET', dropBody : true };
    }

    return { method, dropBody : false };
}

function applyFetchInit( init: RequestCtorInit, options: RequestOptions ): void
{
    if( options.cache !== undefined ){ init.cache = options.cache }

    if( options.credentials !== undefined ){ init.credentials = options.credentials }

    if( options.integrity !== undefined ){ init.integrity = options.integrity }

    if( options.keepalive !== undefined ){ init.keepalive = options.keepalive }

    if( options.mode !== undefined ){ init.mode = options.mode }

    if( options.referrer !== undefined ){ init.referrer = options.referrer }

    if( options.referrerPolicy !== undefined ){ init.referrerPolicy = options.referrerPolicy }

    if( options.priority !== undefined ){ init.priority = options.priority }

    if( options.duplex !== undefined ){ init.duplex = options.duplex }
}

async function drain( response: Response ): Promise<void>
{
    try
    {
        await response.body?.cancel();
    }
    catch
    {
        /* canceled or empty */
    }
}

export default class Client
{
    #options       : ClientOptions;
    #baseHeaders   : Record<string, string>;
    #cookieJar     : CookieJar | undefined;
    #parsedWebroot : ParsedWebroot | undefined;

    constructor( options: ClientOptions = {})
    {
        this.#options = options;
        this.#baseHeaders = lowercaseHeaders( options.headers );
        this.#cookieJar = resolveJar( options.cookieJar );
    }

    get cookieJar(): CookieJar | undefined
    {
        return this.#cookieJar;
    }

    extend( options: ClientOptions ): Client
    {
        const cookieJar = options.cookieJar === undefined
            ? this.#cookieJar
            : resolveJar( options.cookieJar, options.cookieJar === true ? this.#cookieJar : undefined );

        const webroot = ( options.webroot !== undefined || options.baseURL !== undefined )
            ? resolveWebroot( options )
            : resolveWebroot( this.#options );

        return new Client({
            ...this.#options,
            ...options,
            webroot,
            baseURL : undefined,
            headers : mergeHeaders( this.#options.headers, options.headers ),
            hooks   : mergeHooks( this.#options.hooks, options.hooks ),
            cookieJar
        });
    }

    static request<T = unknown>( method: string, url: string, options?: RequestOptions ){ return new Client().request<T>( method, url, options ) }
    static get<T = unknown>( url: string, options?: RequestOptions ){ return new Client().get<T>( url, options ) }
    static post<T = unknown>( url: string, options?: RequestOptions ){ return new Client().post<T>( url, options ) }
    static put<T = unknown>( url: string, options?: RequestOptions ){ return new Client().put<T>( url, options ) }
    static patch<T = unknown>( url: string, options?: RequestOptions ){ return new Client().patch<T>( url, options ) }
    static delete<T = unknown>( url: string, options?: RequestOptions ){ return new Client().delete<T>( url, options ) }
    static head<T = unknown>( url: string, options?: RequestOptions ){ return new Client().head<T>( url, options ) }
    static options<T = unknown>( url: string, options?: RequestOptions ){ return new Client().options<T>( url, options ) }

    request<T = unknown>( method: string, url: string, options?: RequestOptions ){ return this.#send<T>( method.toUpperCase(), url, options ) }
    get<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'GET', url, options ) }
    post<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'POST', url, options ) }
    put<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'PUT', url, options ) }
    patch<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'PATCH', url, options ) }
    delete<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'DELETE', url, options ) }
    head<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'HEAD', url, options ) }
    options<T = unknown>( url: string, options?: RequestOptions ){ return this.#send<T>( 'OPTIONS', url, options ) }

    #resolveUrl( webroot: string | undefined, path: string ): string
    {
        if( /^https?:\/\//i.test( path )){ return path }

        if( !webroot ){ return path }

        if( this.#parsedWebroot?.key !== webroot )
        {
            this.#parsedWebroot = parseWebroot( webroot );
        }

        return resolveParsedUrl( this.#parsedWebroot, path );
    }

    #send<T = unknown>( method: string, url: string, options: RequestOptions = {}): ClientPromise<T>
    {
        const flag: DispatchFlag = { skipAutoJson : false };

        return wrap<T>( this.#dispatch<T>( method, url, options, flag ), flag );
    }

    async #dispatch<T = unknown>( method: string, url: string, options: RequestOptions, flag: DispatchFlag ): Promise<ClientResponse<T>>
    {
        const hooks = mergeHooks( this.#options.hooks, options.hooks );
        const baseHeaders = options.headers
            ? mergeHeaders( this.#baseHeaders, options.headers )
            : { ...this.#baseHeaders };
        const merged: RequestOptions =
        {
            ...this.#options,
            ...options,
            headers            : baseHeaders,
            hooks,
            throwHttpError     : pick( options.throwHttpError, this.#options.throwHttpError, true ),
            timeout            : pick( options.timeout, this.#options.timeout, undefined ),
            retry              : options.retry !== undefined ? options.retry : this.#options.retry,
            validateStatus     : options.validateStatus ?? this.#options.validateStatus,
            fetch              : options.fetch ?? this.#options.fetch,
            webroot            : resolveWebroot( options ) ?? resolveWebroot( this.#options ),
            maxRedirects       : options.maxRedirects ?? this.#options.maxRedirects,
            redirect           : options.redirect ?? this.#options.redirect,
            cache              : options.cache ?? this.#options.cache,
            credentials        : options.credentials ?? this.#options.credentials,
            integrity          : options.integrity ?? this.#options.integrity,
            keepalive          : options.keepalive ?? this.#options.keepalive,
            mode               : options.mode ?? this.#options.mode,
            referrer           : options.referrer ?? this.#options.referrer,
            referrerPolicy     : options.referrerPolicy ?? this.#options.referrerPolicy,
            duplex             : options.duplex ?? this.#options.duplex,
            priority           : options.priority ?? this.#options.priority,
            cancelToken        : options.cancelToken ?? this.#options.cancelToken,
            responseType       : options.responseType ?? this.#options.responseType,
            onUploadProgress   : options.onUploadProgress ?? this.#options.onUploadProgress,
            onDownloadProgress : options.onDownloadProgress ?? this.#options.onDownloadProgress
        };

        const jar = options.cookieJar !== undefined
            ? resolveJar( options.cookieJar, this.#cookieJar )
            : this.#cookieJar;

        const retry = normalizeRetry( merged.retry );
        const doFetch = merged.fetch ?? fetch;
        const manual = followManually( jar, merged );
        const redirectLimit = merged.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

        if( merged.cancelToken?.requested )
        {
            const error = new HttpError( merged.cancelToken.reason || 'Request canceled', { code : 'CANCELED' });

            throw await runBeforeError( error, hooks.beforeError );
        }

        let currentUrl = this.#resolveUrl( merged.webroot, url );
        let currentMethod = method;
        let encoded = encodeRequestBody({
            body      : options.body,
            form      : options.form,
            multipart : options.multipart,
            headers   : baseHeaders
        });
        let redirects = 0;
        let attempt = 0;
        let pendingTemplate: Request | undefined;
        let previousUrl: string | undefined;

        if( options.query )
        {
            const qs = stringify( options.query );

            if( qs )
            {
                const hashIndex = currentUrl.indexOf( '#' );
                const base = hashIndex === -1 ? currentUrl : currentUrl.slice( 0, hashIndex );
                const fragment = hashIndex === -1 ? '' : currentUrl.slice( hashIndex );

                currentUrl = base + ( base.includes( '?' ) ? '&' : '?' ) + qs + fragment;
            }
        }

        const originUrl = currentUrl;

        while( true )
        {
            const composed = composeSignal( merged.signal, merged.timeout, merged.cancelToken?.signal );
            const { signal, timeoutSignal, cancelSignal, userSignal } = composed;

            try
            {
                const headers = new Headers({ ...baseHeaders, ...encoded.headers });

                if( encoded.body instanceof FormData )
                {
                    headers.delete( 'content-type' );
                }

                if( jar )
                {
                    const cookie = jar.get( currentUrl, originUrl, previousUrl );

                    if( cookie )
                    {
                        const existing = headers.get( 'cookie' );

                        headers.set( 'cookie', existing ? `${existing}; ${cookie}` : cookie );
                    }
                }

                let body = ( currentMethod === 'GET' || currentMethod === 'HEAD' ) ? undefined : encoded.body;

                if( body && merged.onUploadProgress && !pendingTemplate )
                {
                    const tracked = await applyUploadProgress( body as BodyInit, merged.onUploadProgress );

                    body = tracked.body;

                    if( tracked.contentType && !headers.has( 'content-type' ))
                    {
                        headers.set( 'content-type', tracked.contentType );
                    }
                }

                let request: Request;
                const overrideActive = Boolean( pendingTemplate );

                if( pendingTemplate )
                {
                    const preservePending = retry.limit > 0 && retry.methods.has( pendingTemplate.method.toUpperCase());
                    const baseReq = preservePending ? pendingTemplate.clone() : pendingTemplate;

                    if( !preservePending ){ pendingTemplate = undefined }

                    const reqInit: RequestCtorInit = {};
                    let needsRebuild = false;

                    if( signal )
                    {
                        reqInit.signal = signal;
                        needsRebuild = true;
                    }

                    if( jar )
                    {
                        const cookie = jar.get( baseReq.url, originUrl, previousUrl );

                        if( cookie )
                        {
                            const cookieHeaders = new Headers( baseReq.headers );
                            const existing = cookieHeaders.get( 'cookie' );

                            cookieHeaders.set( 'cookie', existing ? `${existing}; ${cookie}` : cookie );
                            reqInit.headers = cookieHeaders;
                            needsRebuild = true;
                        }
                    }

                    if( needsRebuild && baseReq.body )
                    {
                        reqInit.duplex = merged.duplex ?? 'half';
                    }

                    request = needsRebuild ? new Request( baseReq, reqInit ) : baseReq;
                }
                else
                {
                    const init: RequestCtorInit =
                    {
                        method   : currentMethod,
                        headers,
                        body     : body as BodyInit | undefined,
                        signal,
                        redirect : manual ? 'manual' : ( merged.redirect ?? 'follow' )
                    };

                    applyFetchInit( init, merged );

                    if( body && ( isStreamingBody( body ) || init.duplex || merged.onUploadProgress ))
                    {
                        init.duplex = merged.duplex ?? 'half';
                    }

                    request = new Request( currentUrl, init );
                }

                const canRetryBody = overrideActive ? Boolean( pendingTemplate ) : !isStreamingBody( encoded.body );

                for( const hook of hooks.beforeRequest )
                {
                    const next = await hook( request, merged );

                    if( next instanceof Request ){ request = next }
                }

                let response: Response;

                composed.request = request;

                try
                {
                    response = await doFetch( request );
                }
                catch( cause )
                {
                    composed.cleanup();

                    const error = abortError( cause, timeoutSignal, cancelSignal, userSignal );

                    if( error.code !== 'CANCELED' && canRetryBody && shouldRetry({ attempt, method : currentMethod, retry, error }))
                    {
                        for( const hook of hooks.beforeRetry )
                        {
                            await hook( request, error, attempt );
                        }

                        await retrySleep( computeRetryDelay( attempt, null, retry ), hooks.beforeError, userSignal, cancelSignal );

                        attempt += 1;

                        continue;
                    }

                    throw await runBeforeError( error, hooks.beforeError );
                }

                if( jar )
                {
                    jar.storeFromResponse( request.url, response.headers );
                }

                if( manual && REDIRECT_STATUS.has( response.status ))
                {
                    const location = response.headers.get( 'location' );

                    if( location && redirects < redirectLimit )
                    {
                        if(( response.status === 307 || response.status === 308 ) && isStreamingBody( encoded.body ))
                        {
                            throw await runBeforeError( new HttpError( 'Cannot follow 307/308 redirect with a streaming body', {
                                status : response.status,
                                code   : 'HTTP_ERROR',
                                response
                            }), hooks.beforeError );
                        }

                        let parsedNext: URL;

                        try
                        {
                            parsedNext = new URL( location, request.url );
                        }
                        catch( cause )
                        {
                            throw await runBeforeError( new HttpError( `Invalid redirect URL: ${location}`, {
                                status : response.status,
                                code   : 'HTTP_ERROR',
                                response,
                                cause
                            }), hooks.beforeError );
                        }

                        if( parsedNext.protocol !== 'http:' && parsedNext.protocol !== 'https:' )
                        {
                            throw await runBeforeError( new HttpError( `Unsupported redirect protocol: ${parsedNext.protocol}`, {
                                status : response.status,
                                code   : 'HTTP_ERROR',
                                response
                            }), hooks.beforeError );
                        }

                        let nextUrl = parsedNext.toString();
                        let override: Request | undefined;
                        const prevOrigin = new URL( request.url ).origin;

                        previousUrl = request.url;
                        pendingTemplate = undefined;

                        for( const hook of hooks.beforeRedirect )
                        {
                            const next = await hook( request, response, nextUrl, merged );

                            if( next instanceof Request )
                            {
                                override = next;
                                nextUrl = next.url;
                            }
                            else if( typeof next === 'string' )
                            {
                                override = undefined;
                                nextUrl = next;
                            }
                        }

                        let parsedFinal: URL;

                        try
                        {
                            parsedFinal = new URL( nextUrl, request.url );
                        }
                        catch( cause )
                        {
                            throw await runBeforeError( new HttpError( `Invalid redirect URL: ${nextUrl}`, {
                                status : response.status,
                                code   : 'HTTP_ERROR',
                                response,
                                cause
                            }), hooks.beforeError );
                        }

                        if( parsedFinal.protocol !== 'http:' && parsedFinal.protocol !== 'https:' )
                        {
                            throw await runBeforeError( new HttpError( `Unsupported redirect protocol: ${parsedFinal.protocol}`, {
                                status : response.status,
                                code   : 'HTTP_ERROR',
                                response
                            }), hooks.beforeError );
                        }

                        if( override )
                        {
                            pendingTemplate = override;
                            currentUrl = parsedFinal.toString();
                            currentMethod = override.method;
                        }
                        else
                        {
                            currentUrl = parsedFinal.toString();

                            const redirected = redirectMethod( currentMethod, response.status );

                            currentMethod = redirected.method;

                            if( redirected.dropBody )
                            {
                                encoded = { body : undefined, headers : {} };

                                for( const key of BODY_HEADERS )
                                {
                                    delete baseHeaders[key];
                                }
                            }
                        }

                        if( parsedFinal.origin !== prevOrigin )
                        {
                            for( const key of SENSITIVE_HEADERS )
                            {
                                delete baseHeaders[key];
                                delete encoded.headers[key];
                            }
                        }

                        redirects += 1;
                        await drain( response );
                        continue;
                    }

                    if( location && redirectLimit > 0 && redirects >= redirectLimit )
                    {
                        throw await runBeforeError( new HttpError( `Too many redirects (${redirectLimit})`, {
                            status : response.status,
                            code   : 'HTTP_ERROR',
                            response
                        }), hooks.beforeError );
                    }
                }

                if( canRetryBody && shouldRetry({ attempt, method : currentMethod, retry, status : response.status }))
                {
                    composed.cleanup();

                    for( const hook of hooks.beforeRetry )
                    {
                        await hook( request, undefined, attempt, response );
                    }

                    await drain( response );

                    await retrySleep( computeRetryDelay( attempt, response.headers.get( 'retry-after' ), retry ), hooks.beforeError, userSignal, cancelSignal );

                    attempt += 1;
                    continue;
                }

                for( const hook of hooks.afterResponse )
                {
                    const next = await hook( request, response, merged );

                    if( next instanceof Response ){ response = next }
                }

                if( merged.onDownloadProgress )
                {
                    response = applyDownloadProgress( response, merged.onDownloadProgress );
                }

                if( !statusAllowed( response.status, merged ))
                {
                    let bodyData: unknown;

                    try
                    {
                        bodyData = await withSignal( readErrorBody( response ), signal );
                    }
                    catch( cause )
                    {
                        throw await runBeforeError( abortError( cause, timeoutSignal, cancelSignal, userSignal ), hooks.beforeError );
                    }

                    const error = new HttpError( `Request failed with status ${response.status}`, {
                        status : response.status,
                        code   : 'HTTP_ERROR',
                        body   : bodyData,
                        response
                    });

                    throw await runBeforeError( error, hooks.beforeError );
                }

                const res = new ClientResponse<T>( response );

                if( !flag.skipAutoJson && shouldParseJson( merged, response ))
                {
                    try
                    {
                        await withSignal( res.json<T>(), signal );
                    }
                    catch( cause )
                    {
                        if( cause instanceof SyntaxError ){ throw cause }

                        throw await runBeforeError( abortError( cause, timeoutSignal, cancelSignal, userSignal ), hooks.beforeError );
                    }
                }

                return res;
            }
            finally
            {
                composed.cleanup();
            }
        }
    }
}

export { Client };
