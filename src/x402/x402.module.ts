import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { VaultModule } from '../vault/vault.module';
import { WalletModule } from '../wallet/wallet.module';
import { X402ClientService } from './x402-client.service';
import { X402ClientController } from './x402-client.controller';

@Module({
  imports: [ConfigModule, VaultModule, WalletModule],
  controllers: [X402ClientController],
  providers: [X402ClientService],
  exports: [X402ClientService],
})
export class X402Module {}
