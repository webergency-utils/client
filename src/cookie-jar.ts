class DefaultMap<K, V> extends Map<K, V>
{
    get( key: K, factory?: () => V ): V | undefined
    {
        if( factory && !this.has( key ))
        {
            this.set( key, factory());
        }

        return super.get( key );
    }
}

export type SameSite = 'strict' | 'lax' | 'none';

export type CookieRecord =
    {
        name      : string
        value     : string
        domain    : string
        path      : string
        secure?   : boolean
        expires?  : number
        httpOnly? : boolean
        sameSite? : SameSite
        hostOnly? : boolean
    };

type StoredCookie = CookieRecord &
{
    sourceSite   : string
    sameSite     : SameSite
    hostOnly     : boolean
    cleanDomain  : string
    encoded      : string
    creationTime : number
};

type PathMap = DefaultMap<string, Map<string, StoredCookie>>;
type DomainMap = DefaultMap<string, PathMap>;
type RootMap = DefaultMap<string, DomainMap>;

const MULTI_PART_TLD_RE = /^(?:co|org|gov|ac|net|edu|or|ne|com)\.[a-z]{2}$/i;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const MAX_AGE_RE = /^-?\d+$/;
const SET_COOKIE_SPLIT_RE = /,(?=\s*[^;,=\s]+=)/;
const DOT_CHAR = 46;
const SLASH_CHAR = 47;

function cleanHost( domain: string ): string
{
    const lower = domain.toLowerCase();

    return lower.charCodeAt( 0 ) === DOT_CHAR ? lower.replace( /^\.+/, '' ) : lower;
}

function stripTrailingDots( domain: string ): string
{
    return domain.replace( /\.+$/, '' );
}

function isPublicSuffix( domain: string ): boolean
{
    const clean = stripTrailingDots( cleanHost( domain ));

    if( !clean || !clean.includes( '.' )){ return true }

    return MULTI_PART_TLD_RE.test( clean );
}

function root( domain: string ): string
{
    const clean = stripTrailingDots( cleanHost( domain ));
    const lastDot = clean.lastIndexOf( '.' );

    if( lastDot === -1 ){ return clean }

    const secondLastDot = clean.lastIndexOf( '.', lastDot - 1 );

    if( secondLastDot === -1 ){ return clean }

    const lastTwo = clean.slice( secondLastDot + 1 );

    if( MULTI_PART_TLD_RE.test( lastTwo ))
    {
        const thirdLastDot = clean.lastIndexOf( '.', secondLastDot - 1 );

        return thirdLastDot === -1 ? clean : clean.slice( thirdLastDot + 1 );
    }

    return lastTwo;
}

function defaultPath( pathname: string ): string
{
    if( !pathname || !pathname.startsWith( '/' )){ return '/' }

    const lastSlash = pathname.lastIndexOf( '/' );

    if( lastSlash <= 0 ){ return '/' }

    return pathname.slice( 0, lastSlash );
}

function pathMatch( requestPath: string, cookiePath: string ): boolean
{
    const reqPath = requestPath || '/';

    return reqPath === cookiePath
        || ( reqPath.startsWith( cookiePath ) && ( cookiePath.endsWith( '/' ) || reqPath.charCodeAt( cookiePath.length ) === SLASH_CHAR ));
}

function isIpHostname( host: string ): boolean
{
    if( host.startsWith( '[' ) || host.includes( ':' )){ return true }

    return IPV4_RE.test( host );
}

function siteKey( url: URL ): string
{
    const host = url.hostname.toLowerCase();
    const domain = isIpHostname( host ) ? host : root( host );

    return url.protocol + '//' + domain;
}

function parseSameSite( value: string ): SameSite
{
    const mode = value.toLowerCase();

    if( mode === 'none' ){ return 'none' }

    if( mode === 'strict' ){ return 'strict' }

    return 'lax';
}

function domainMatch( host: string, cookieDomain: string ): boolean
{
    const h = host.toLowerCase();
    const d = cleanHost( cookieDomain );

    return h === d || h.endsWith( '.' + d );
}

function parseOptionalUrl( raw?: string ): URL | undefined
{
    if( !raw ){ return undefined }

    try
    {
        return new URL( raw );
    }
    catch
    {
        return undefined;
    }
}

function parseSetCookie( cookieStr: string, url: URL ): StoredCookie | undefined
{
    const parts = cookieStr.split( ';' );
    const eqIdx = parts[0].indexOf( '=' );

    if( eqIdx <= 0 ){ return undefined }

    const name = parts[0].slice( 0, eqIdx ).trim();
    const value = parts[0].slice( eqIdx + 1 ).trim();

    if( !name ){ return undefined }

    if( CONTROL_CHAR_RE.test( name ) || CONTROL_CHAR_RE.test( value )){ return undefined }

    const host = url.hostname.toLowerCase();
    const cookie: StoredCookie =
    {
        name,
        value,
        domain       : '.' + host,
        path         : defaultPath( url.pathname ),
        sourceSite   : siteKey( url ),
        sameSite     : 'lax',
        hostOnly     : true,
        cleanDomain  : host,
        encoded      : name + '=' + value,
        creationTime : 0
    };
    let hasMaxAge = false;

    for( let i = 1; i < parts.length; ++i )
    {
        const attrEq = parts[i].indexOf( '=' );
        const key = ( attrEq === -1 ? parts[i] : parts[i].slice( 0, attrEq )).trim().toLowerCase();
        const val = attrEq === -1 ? '' : parts[i].slice( attrEq + 1 ).trim();

        if( key === 'domain' && val )
        {
            const normalized = cleanHost( val );

            if( normalized )
            {
                cookie.domain = '.' + normalized;
                cookie.cleanDomain = normalized;
                cookie.hostOnly = false;
            }
        }
        else if( key === 'path' )
        {
            cookie.path = val && val.startsWith( '/' ) ? val : defaultPath( url.pathname );
        }
        else if( key === 'secure' )
        {
            cookie.secure = true;
        }
        else if( key === 'httponly' )
        {
            cookie.httpOnly = true;
        }
        else if( key === 'max-age' )
        {
            if( MAX_AGE_RE.test( val ))
            {
                const seconds = parseInt( val, 10 );

                hasMaxAge = true;
                cookie.expires = seconds <= 0 ? 0 : Date.now() + 1000 * seconds;
            }
        }
        else if( key === 'expires' )
        {
            if( !hasMaxAge )
            {
                const ts = Date.parse( val );

                if( !Number.isNaN( ts ))
                {
                    cookie.expires = ts;
                }
            }
        }
        else if( key === 'samesite' )
        {
            cookie.sameSite = parseSameSite( val );
        }
    }

    if( cookie.sameSite === 'none' && !cookie.secure ){ return undefined }

    return cookie;
}

export default class CookieJar
{
    #domains : RootMap = new DefaultMap();
    #seq = 0;

    #prune( rootKey: string, domainKey: string, pathKey: string, rootMap: DomainMap, domainMap: PathMap, pathMap: Map<string, StoredCookie> ): void
    {
        if( pathMap.size === 0 ){ domainMap.delete( pathKey ) }

        if( domainMap.size === 0 ){ rootMap.delete( domainKey ) }

        if( rootMap.size === 0 ){ this.#domains.delete( rootKey ) }
    }

    set( url: string, cookieStr: string ): void
    {
        let parsed: URL;

        try
        {
            parsed = new URL( url );
        }
        catch
        {
            return;
        }

        const cookie = parseSetCookie( cookieStr, parsed );

        if( !cookie ){ return }

        const host = parsed.hostname.toLowerCase();

        if( !cookie.hostOnly )
        {
            if( isIpHostname( host ))
            {
                if( cookie.cleanDomain !== host ){ return }

                cookie.domain = '.' + host;
                cookie.hostOnly = true;
            }
            else if( isPublicSuffix( cookie.domain ) || !domainMatch( host, cookie.domain ))
            {
                return;
            }
        }

        const isHttps = parsed.protocol === 'https:';

        if( cookie.secure && !isHttps ){ return }

        if( cookie.name.startsWith( '__Secure-' ) && !( cookie.secure && isHttps )){ return }

        if( cookie.name.startsWith( '__Host-' ) && !( cookie.secure && isHttps && cookie.hostOnly && cookie.path === '/' )){ return }

        const now = Date.now();
        const domainKey = cookie.hostOnly ? host : cookie.domain;
        const rootKey = root( cookie.domain );
        const existingRootMap = this.#domains.get( rootKey );
        const existingDomainMap = existingRootMap?.get( domainKey );
        const existingPathMap = existingDomainMap?.get( cookie.path );
        const existing = existingPathMap?.get( cookie.name );

        if( existing && existing.secure && !isHttps && ( existing.expires === undefined || existing.expires > now )){ return }

        const expired = cookie.expires !== undefined && cookie.expires <= now;

        if( expired )
        {
            if( existingPathMap )
            {
                existingPathMap.delete( cookie.name );
                this.#prune( rootKey, domainKey, cookie.path, existingRootMap!, existingDomainMap!, existingPathMap );
            }

            return;
        }

        const rootMap = existingRootMap ?? this.#domains.get( rootKey, () => new DefaultMap())!;
        const domainMap = existingDomainMap ?? rootMap.get( domainKey, () => new DefaultMap())!;
        const pathMap = existingPathMap ?? domainMap.get( cookie.path, () => new Map())!;

        if( existing )
        {
            cookie.creationTime = existing.creationTime;
        }
        else
        {
            this.#seq += 1;
            cookie.creationTime = this.#seq;
        }

        pathMap.set( cookie.name, cookie );
    }

    storeFromResponse( url: string, headers: Headers ): void
    {
        let list: string[];

        if( typeof headers.getSetCookie === 'function' )
        {
            list = headers.getSetCookie();
        }
        else
        {
            const combined = typeof headers.get === 'function' ? headers.get( 'set-cookie' ) : null;

            list = combined ? combined.split( SET_COOKIE_SPLIT_RE ) : [];
        }

        for( const cookieStr of list )
        {
            this.set( url, cookieStr );
        }
    }

    get( url: string, initiator?: string, previousUrl?: string ): string
    {
        let parsed: URL;

        try
        {
            parsed = new URL( url );
        }
        catch
        {
            return '';
        }

        const host = parsed.hostname.toLowerCase();
        const hostRoot = root( host );
        const cookies = this.#domains.get( hostRoot );

        if( !cookies ){ return '' }

        const initiatorUrl = parseOptionalUrl( initiator );
        const previousParsed = parseOptionalUrl( previousUrl );
        const requestSite = parsed.protocol + '//' + ( isIpHostname( host ) ? host : hostRoot );
        const firstParty = !initiatorUrl || siteKey( initiatorUrl ) === requestSite;
        const directParty = !previousParsed || siteKey( previousParsed ) === requestSite;
        const matched: StoredCookie[] = [];
        const reqPath = parsed.pathname;
        const now = Date.now();

        for( const [ subdomain, paths ] of cookies.entries())
        {
            if( !domainMatch( host, subdomain )){ continue }

            for( const [ cookiePath, pathCookies ] of paths.entries())
            {
                if( !pathMatch( reqPath, cookiePath )){ continue }

                for( const cookie of pathCookies.values())
                {
                    if( cookie.hostOnly && host !== cookie.cleanDomain ){ continue }

                    if( cookie.expires !== undefined && cookie.expires <= now )
                    {
                        pathCookies.delete( cookie.name );

                        continue;
                    }

                    if( cookie.secure && parsed.protocol !== 'https:' ){ continue }

                    if( cookie.sameSite !== 'none' )
                    {
                        if( cookie.sourceSite !== requestSite ){ continue }

                        if( !firstParty ){ continue }

                        if( cookie.sameSite === 'strict' && !directParty ){ continue }
                    }

                    matched.push( cookie );
                }

                if( pathCookies.size === 0 ){ paths.delete( cookiePath ) }
            }

            if( paths.size === 0 ){ cookies.delete( subdomain ) }
        }

        if( cookies.size === 0 ){ this.#domains.delete( hostRoot ) }

        matched.sort(( a, b ) => b.path.length - a.path.length || a.creationTime - b.creationTime );

        let result = '';

        for( const cookie of matched )
        {
            result = result ? result + '; ' + cookie.encoded : cookie.encoded;
        }

        return result;
    }

    cookies(): CookieRecord[]
    {
        const list: CookieRecord[] = [];
        const now = Date.now();

        for( const [ rootKey, rootMap ] of this.#domains.entries())
        {
            for( const [ domainKey, domainMap ] of rootMap.entries())
            {
                for( const [ pathKey, pathMap ] of domainMap.entries())
                {
                    for( const [ name, cookie ] of pathMap.entries())
                    {
                        if( cookie.expires !== undefined && cookie.expires <= now )
                        {
                            pathMap.delete( name );

                            continue;
                        }

                        list.push({
                            name     : cookie.name,
                            value    : cookie.value,
                            domain   : cookie.domain,
                            path     : cookie.path,
                            secure   : cookie.secure,
                            expires  : cookie.expires,
                            httpOnly : cookie.httpOnly,
                            sameSite : cookie.sameSite,
                            hostOnly : cookie.hostOnly
                        });
                    }

                    if( pathMap.size === 0 ){ domainMap.delete( pathKey ) }
                }

                if( domainMap.size === 0 ){ rootMap.delete( domainKey ) }
            }

            if( rootMap.size === 0 ){ this.#domains.delete( rootKey ) }
        }

        return list;
    }
}
