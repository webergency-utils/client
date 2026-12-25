import { getBuffer } from './runtime';

const TEXT_DECODER = new TextDecoder();

export default class ClientResponse<T = unknown>
{
    readonly ok      : boolean;
    readonly status  : number;
    readonly headers : Headers;
    readonly url     : string;
    data             : T | undefined;

    #response     : Response;
    #buffer       : Uint8Array | undefined;
    #bytesPromise : Promise<Uint8Array> | undefined;
    #parsedJson   : { value : unknown } | undefined;

    constructor( response: Response )
    {
        this.#response = response;
        this.ok = response.ok;
        this.status = response.status;
        this.headers = response.headers;
        this.url = response.url;
    }

    get raw(): Response
    {
        return this.#response;
    }

    async #bytes(): Promise<Uint8Array>
    {
        if( !this.#buffer )
        {
            this.#bytesPromise ??= this.#response.arrayBuffer().then( ab =>
            {
                this.#buffer = new Uint8Array( ab );

                return this.#buffer;
            });

            return this.#bytesPromise;
        }

        return this.#buffer;
    }

    async json<U = T>(): Promise<U>
    {
        if( !this.#parsedJson )
        {
            const text = TEXT_DECODER.decode( await this.#bytes());

            this.#parsedJson = { value : text ? JSON.parse( text ) : undefined };
            this.data = this.#parsedJson.value as T | undefined;
        }

        return this.#parsedJson.value as U;
    }

    async text(): Promise<string>
    {
        return TEXT_DECODER.decode( await this.#bytes());
    }

    async buffer(): Promise<Uint8Array>
    {
        const bytes = await this.#bytes();

        const BufferCtor = getBuffer();

        if( BufferCtor ){ return BufferCtor.from( bytes ) }

        return bytes.slice();
    }

    stream(): ReadableStream<Uint8Array>
    {
        if( this.#buffer )
        {
            const bytes = this.#buffer;

            return new ReadableStream({
                start( controller )
                {
                    controller.enqueue( bytes );
                    controller.close();
                }
            });
        }

        if( this.#bytesPromise )
        {
            const bytesPromise = this.#bytes();

            return new ReadableStream({
                async pull( controller )
                {
                    const bytes = await bytesPromise;

                    controller.enqueue( bytes );
                    controller.close();
                }
            });
        }

        return this.#response.body ?? new ReadableStream({
            start( controller )
            {
                controller.close();
            }
        });
    }
}
