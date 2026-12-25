export type RetryDelay = ( attempt: number, retryAfter: string | null ) => number;

export type RetryOptions =
    {
        limit?       : number
        methods?     : string[]
        statusCodes? : number[]
        delay?       : RetryDelay
        jitter?      : boolean | number
    };

export type NormalizedRetry =
    {
        limit       : number
        methods     : Set<string>
        statusCodes : Set<number>
        delay?      : RetryDelay
        jitter      : number
    };

const DEFAULT_METHODS = [ 'GET', 'HEAD', 'PUT', 'DELETE' ];
const DEFAULT_STATUS = [ 429, 502, 503, 504 ];
const DEFAULT_METHODS_SET = new Set( DEFAULT_METHODS );
const DEFAULT_STATUS_SET = new Set( DEFAULT_STATUS );
const DEFAULT_RETRY: NormalizedRetry =
{
    limit       : 2,
    methods     : DEFAULT_METHODS_SET,
    statusCodes : DEFAULT_STATUS_SET,
    jitter      : 0
};
const MAX_RETRY_DELAY = 30_000;

export function normalizeRetry( retry: number | RetryOptions | undefined ): NormalizedRetry
{
    if( retry === undefined ){ return DEFAULT_RETRY }

    if( typeof retry === 'number' )
    {
        const limit = Number.isFinite( retry ) ? Math.max( 0, Math.floor( retry )) : 0;

        return {
            limit,
            methods     : DEFAULT_METHODS_SET,
            statusCodes : DEFAULT_STATUS_SET,
            jitter      : 0
        };
    }

    const rawLimit = retry.limit ?? 2;
    const limit = Number.isFinite( rawLimit ) ? Math.max( 0, Math.floor( rawLimit )) : 0;
    const jitter = retry.jitter === true
        ? 0.2
        : ( typeof retry.jitter === 'number' ? ( Number.isFinite( retry.jitter ) ? Math.max( 0, retry.jitter ) : 0 ) : 0 );

    return {
        limit,
        methods     : retry.methods ? new Set( retry.methods.map( m => m.toUpperCase())) : DEFAULT_METHODS_SET,
        statusCodes : retry.statusCodes ? new Set( retry.statusCodes ) : DEFAULT_STATUS_SET,
        delay       : retry.delay,
        jitter
    };
}

export function retryDelay( attempt: number, retryAfter: string | null ): number
{
    if( retryAfter )
    {
        const trimmed = retryAfter.trim();

        if( trimmed )
        {
            const seconds = Number( trimmed );

            if( Number.isFinite( seconds ))
            {
                return Math.min( MAX_RETRY_DELAY, Math.max( 0, seconds * 1000 ));
            }

            const date = Date.parse( trimmed );

            if( !Number.isNaN( date ))
            {
                return Math.min( MAX_RETRY_DELAY, Math.max( 0, date - Date.now()));
            }
        }
    }

    return Math.min( MAX_RETRY_DELAY, 250 * Math.pow( 2, attempt ));
}

export function computeRetryDelay( attempt: number, retryAfter: string | null, retry: NormalizedRetry, random = Math.random ): number
{
    const rawBase = retry.delay ? retry.delay( attempt, retryAfter ) : retryDelay( attempt, retryAfter );
    const base = Number.isFinite( rawBase ) ? Math.max( 0, rawBase ) : 0;

    if( retry.jitter <= 0 ){ return base }

    return Math.round( base * ( 1 + random() * retry.jitter ));
}

export function shouldRetry( input:
{
    attempt : number
    method  : string
    retry   : NormalizedRetry
    status? : number
    error?  : unknown
}): boolean
{
    if( input.attempt >= input.retry.limit ){ return false }

    if( !input.retry.methods.has( input.method.toUpperCase())){ return false }

    if( input.status !== undefined )
    {
        return input.retry.statusCodes.has( input.status );
    }

    return input.error !== undefined;
}
