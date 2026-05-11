import { Body, Controller, Post, Request } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiCreatedResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { IsString, IsUrl } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { X402ClientService, X402FetchResult } from './x402-client.service';

class X402FetchDto {
  @IsString()
  @ApiProperty({ description: 'Custodial user_id to pay with.' })
  user_id: string;

  @IsString()
  @IsUrl({ require_tld: false, require_protocol: true })
  @ApiProperty({
    description: 'URL of the x402-protected resource to fetch.',
    example: 'https://x402.goplausible.xyz/examples/weather',
  })
  url: string;
}

@ApiBearerAuth()
@Controller()
@ApiUnauthorizedResponse({ description: 'Unauthorized' })
export class X402ClientController {
  constructor(private readonly service: X402ClientService) {}

  @Post('wallet/x402/fetch/')
  @ApiOperation({
    summary: 'Pay an x402 resource using the custodial user wallet',
    description:
      "Fetches an x402-protected URL on behalf of `user_id`. If the resource returns 402, the user's " +
      'custodial wallet signs the payment via Vault and the request is retried with proof of payment.',
  })
  @ApiCreatedResponse({ description: 'The x402 request completed.' })
  async fetch(@Request() req: any, @Body() body: X402FetchDto): Promise<X402FetchResult> {
    return this.service.fetch(body.user_id, req.vault_token, body.url);
  }
}
