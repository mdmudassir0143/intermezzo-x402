import { Injectable, Logger } from '@nestjs/common';
import { x402Client, wrapFetchWithPayment, x402HTTPClient } from '@x402/fetch';
import { ALGORAND_MAINNET_CAIP2, ALGORAND_TESTNET_CAIP2, ExactAvmScheme } from '@x402/avm';
import { WalletService } from '../wallet/wallet.service';
import { VaultService } from '../vault/vault.service';
import { IntermezzoAvmSigner } from './intermezzo-avm-signer';

export interface X402FetchResult {
  /** HTTP status of the final response (after payment retry, if any). */
  status: number;
  /** Parsed JSON body, or text if not JSON. */
  body: unknown;
  /** Address used to pay. */
  payer?: string;
  /** Decoded `Payment-Response` header from the resource server, when present. */
  paymentResponse?: unknown;
}

@Injectable()
export class X402ClientService {
  private readonly logger = new Logger(X402ClientService.name);

  constructor(
    private readonly walletService: WalletService,
    private readonly vault: VaultService,
  ) {}

  /**
   * Fetch an x402-protected URL on behalf of `userId`. If the resource returns
   * 402, this signs the payment via Vault transit and retries with the
   * payment-signature header. Both Algorand TestNet and MainNet schemes are
   * registered so the same client works against either network.
   */
  async fetch(userId: string, vaultToken: string, url: string): Promise<X402FetchResult> {
    const userInfo = await this.walletService.getUserInfo(userId, vaultToken);
    const signer = new IntermezzoAvmSigner(userInfo.public_address, userId, vaultToken, this.vault);

    const client = new x402Client();
    client.register(ALGORAND_TESTNET_CAIP2, new ExactAvmScheme(signer));
    client.register(ALGORAND_MAINNET_CAIP2, new ExactAvmScheme(signer));

    const fetchWithPayment = wrapFetchWithPayment(globalThis.fetch, client);
    const response = await fetchWithPayment(url, { method: 'GET' });

    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON, leave as text
    }

    let paymentResponse: unknown;
    try {
      paymentResponse = new x402HTTPClient(client).getPaymentSettleResponse((n) =>
        response.headers.get(n),
      );
    } catch (e) {
      this.logger.warn(`Failed to parse settle response header: ${(e as Error).message}`);
    }

    return {
      status: response.status,
      body,
      payer: signer.address,
      paymentResponse,
    };
  }
}
