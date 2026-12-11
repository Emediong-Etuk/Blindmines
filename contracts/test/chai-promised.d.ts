// `rejected` comes from chai-as-promised (registered at runtime by @nomicfoundation/hardhat-chai-matchers).
// chai-as-promised 8 ships no types for chai 4, so declare the two assertions the tests use.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Chai {
    interface Assertion {
      rejected: Promise<void>;
      rejectedWith(expected?: unknown, message?: string | RegExp): Promise<void>;
    }
  }
}
export {};
