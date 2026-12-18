import type { Payvora } from '../server/payvora.js'
import { METHOD_OWNERS, NAMESPACE_FEATURE } from './owners.js'
import { FEATURE_PRESETS, FEATURES, type FeatureId, type FeaturePresetName } from './registry.js'

type Trim<S extends string> = S extends ` ${infer Rest}` ? Trim<Rest> : S extends `${infer Rest} ` ? Trim<Rest> : S

type SplitComma<S extends string> = S extends `${infer Head},${infer Tail}` ? Trim<Head> | SplitComma<Tail> : Trim<S>

type TokenOf<F> = F extends readonly (infer Item)[]
  ? Item extends string ? Trim<Item> : never
  : F extends string ? SplitComma<F> : never

type ExpandToken<T extends string> = T extends FeaturePresetName
  ? (typeof FEATURE_PRESETS)[T][number]
  : T extends FeatureId ? T : never

type BadToken<T extends string> = T extends ''
  ? 'empty'
  : T extends FeaturePresetName ? never
  : T extends FeatureId ? never
  : T

type SelectedOf<F> = ExpandToken<TokenOf<F> & string>

type BadOf<F> = BadToken<TokenOf<F> & string>

type ReqAll<Id extends FeatureId> = (typeof FEATURES)[Id]['requires']['all'][number]

type ReqAny<Id extends FeatureId> = (typeof FEATURES)[Id]['requires']['any'][number]

type MissingAll<S extends FeatureId> = {
  [Id in S]: [ReqAll<Id>] extends [never] ? never : ReqAll<Id> extends S ? never : Id
}[S]

type MissingAny<S extends FeatureId> = {
  [Id in S]: [ReqAny<Id>] extends [never] ? never : Extract<ReqAny<Id>, S> extends never ? Id : never
}[S]

type Enabled<S extends string> = S | 'core'

type NamespaceDefault<N extends string> = N extends keyof typeof NAMESPACE_FEATURE ? (typeof NAMESPACE_FEATURE)[N] : 'core'

type MethodOwnerOf<Qualified extends string, Fallback extends string> = Qualified extends `${infer Ns}.${infer Method}`
  ? Ns extends keyof typeof METHOD_OWNERS
    ? Method extends keyof (typeof METHOD_OWNERS)[Ns]
      ? (typeof METHOD_OWNERS)[Ns][Method]
      : Fallback
    : Fallback
  : Fallback

type NarrowProps<T, Ns extends string, Fallback extends string, On extends string> = {
  [K in keyof T as K extends string ? MethodOwnerOf<`${Ns}.${K}`, Fallback> extends On ? K : never : never]: T[K]
}

type ClientNamespace =
  | 'catalog'
  | 'catalogs'
  | 'accounts'
  | 'credits'
  | 'trials'
  | 'checkout'
  | 'discounts'
  | 'portal'
  | 'subscriptions'
  | 'vouchers'
  | 'admin'
  | 'services'
  | 'quotes'
  | 'orders'
  | 'purchases'
  | 'fulfillment'

type NarrowedNamespace<N extends ClientNamespace, S extends string> = NarrowProps<Payvora[N], N, NamespaceDefault<N>, Enabled<S>>

type HasKeys<T> = [keyof T] extends [never] ? false : true

type ClientNamespaces<S extends string> = {
  [N in ClientNamespace as HasKeys<NarrowedNamespace<N, S>> extends true ? N : never]: NarrowedNamespace<N, S>
}

type CoreSurface = Pick<
  Payvora,
  | 'config'
  | 'stripe'
  | 'store'
  | 'events'
  | 'outbox'
  | 'invoices'
  | 'maintenance'
  | 'webhooks'
  | 'discovery'
  | 'recordEvent'
  | 'withEvents'
  | 'readyPromise'
  | 'migrate'
  | 'close'
  | 'doctor'
  | 'reconcile'
  | 'redactedConfig'
>

type WithRegister<S extends string> = 'guest-orders' extends S ? Pick<Payvora, 'registerService'> : Record<never, never>

type NarrowClient<S extends FeatureId> = CoreSurface & ClientNamespaces<S> & WithRegister<S>

export type PayvoraCore = CoreSurface

export type PayvoraFeatureTypeError<Missing extends string> = {
  readonly __payvoraFeatureError: Missing
}

type MissingOf<S extends FeatureId> = MissingAll<S> | MissingAny<S>

type ResolveClient<F> = [string] extends [F]
  ? Payvora
  : [undefined] extends [F]
    ? Payvora
    : [BadOf<F>] extends [never]
      ? [SelectedOf<F>] extends [never]
        ? PayvoraFeatureTypeError<'empty'>
        : SelectedOf<F> extends FeatureId
          ? [MissingOf<SelectedOf<F>>] extends [never]
            ? FeatureId extends SelectedOf<F>
              ? Payvora
              : NarrowClient<SelectedOf<F>>
            : PayvoraFeatureTypeError<MissingOf<SelectedOf<F>>>
          : PayvoraFeatureTypeError<'invalid'>
      : PayvoraFeatureTypeError<BadOf<F> & string>

export type PayvoraClient<F> = [string] extends [F]
  ? Payvora
  : [undefined] extends [F]
    ? Payvora
    : F extends readonly (infer Item)[]
      ? string extends Item
        ? Payvora
        : ResolveClient<F>
      : F extends unknown
        ? ResolveClient<F>
        : never

type ResolveBuyer<Api, F> = [string] extends [F]
  ? Api
  : [undefined] extends [F]
    ? Api
    : [BadOf<F>] extends [never]
      ? [SelectedOf<F>] extends [never]
        ? PayvoraFeatureTypeError<'empty'>
        : SelectedOf<F> extends FeatureId
          ? [MissingOf<SelectedOf<F>>] extends [never]
            ? NarrowProps<Api, 'buyer', 'guest-orders', Enabled<SelectedOf<F>>>
            : PayvoraFeatureTypeError<MissingOf<SelectedOf<F>>>
          : PayvoraFeatureTypeError<'invalid'>
      : PayvoraFeatureTypeError<BadOf<F> & string>

export type BuyerView<Api, F> = [string] extends [F]
  ? Api
  : [undefined] extends [F]
    ? Api
    : F extends readonly (infer Item)[]
      ? string extends Item
        ? Api
        : ResolveBuyer<Api, F>
      : F extends unknown
        ? ResolveBuyer<Api, F>
        : never

export type BuyerClient<F = undefined> = BuyerView<import('../buyer/client.js').BuyerApi, F>

type Token = FeaturePresetName | FeatureId

type MatchLiteral<I, K extends string> = I extends { features: K } ? PayvoraClient<K> : never

type MatchSingle<I> = { [K in Token]: MatchLiteral<I, K> }[Token]

type MatchOneArray<I> = {
  [K in Token]: I extends { features: readonly [K] } ? PayvoraClient<readonly [K]> : never
}[Token]

type MatchPair<I> = {
  [A in Token]: {
    [B in Token]: MatchLiteral<I, `${A},${B}`> | (I extends { features: readonly [A, B] } ? PayvoraClient<readonly [A, B]> : never)
  }[Token]
}[Token]

type MatchTriple<I> = {
  [A in FeaturePresetName]: {
    [B in FeatureId]: {
      [C in FeatureId]: MatchLiteral<I, `${A},${B},${C}`> | (I extends { features: readonly [A, B, C] } ? PayvoraClient<readonly [A, B, C]> : never)
    }[FeatureId]
  }[FeatureId]
}[FeaturePresetName]

type Matched<I> = MatchSingle<I> | MatchOneArray<I> | MatchPair<I> | MatchTriple<I>

export type ClientFromInput<I> = [Matched<I>] extends [never] ? Payvora : Matched<I>
