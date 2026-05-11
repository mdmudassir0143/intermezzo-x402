import type { ClientAvmSigner } from '@x402/avm';
import { decodeTransaction, encodeSignedTransaction } from '@algorandfoundation/algokit-utils/transact';
import { VaultService } from '../vault/vault.service';

const TX_PREFIX = new TextEncoder().encode('TX');

/**
 * x402 client signer for Intermezzo custodial wallets.
 *
 * Implements `ClientAvmSigner` from `@x402/avm` by delegating Ed25519 signing
 * to `VaultService.signAsUser` — the user's private key never leaves Vault.
 *
 * The x402 library hands us raw msgpack transaction bytes; Algorand signs
 * over `"TX" + msgpack(txn)`, so we prepend the domain prefix before
 * forwarding to Vault transit, then wrap the resulting 64-byte signature
 * with algokit-utils' `encodeSignedTransaction` to produce the signed
 * transaction envelope x402 expects.
 */
export class IntermezzoAvmSigner implements ClientAvmSigner {
  constructor(
    public readonly address: string,
    private readonly userId: string,
    private readonly vaultToken: string,
    private readonly vault: VaultService,
  ) {}

  async signTransactions(txns: Uint8Array[], indexesToSign?: number[]): Promise<(Uint8Array | null)[]> {
    const indexes = indexesToSign ?? txns.map((_, i) => i);
    const result: (Uint8Array | null)[] = txns.map(() => null);

    for (const i of indexes) {
      const rawBytes = txns[i];
      const toSign = new Uint8Array(TX_PREFIX.length + rawBytes.length);
      toSign.set(TX_PREFIX, 0);
      toSign.set(rawBytes, TX_PREFIX.length);

      const vaultRawSig: Buffer = await this.vault.signAsUser(this.userId, toSign, this.vaultToken);
      // Vault transit returns "vault:v1:<base64-signature>" — strip the prefix.
      const sigBase64 = vaultRawSig.toString().split(':')[2];
      const sig = new Uint8Array(Buffer.from(sigBase64, 'base64'));

      const txnObject = decodeTransaction(rawBytes);
      result[i] = encodeSignedTransaction({ txn: txnObject, sig });
    }
    return result;
  }
}
