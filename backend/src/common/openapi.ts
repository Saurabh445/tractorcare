import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/**
 * Version of the HTTP contract (bump when the API changes incompatibly). It is deliberately a constant, not read
 * from package.json, so the committed packages/api_contracts/openapi.json only changes when the API does.
 */
export const API_VERSION = '0.1.0';

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Tractor Service Platform API')
    .setDescription(
      'REST API shared by the customer app, the mechanic app and the admin dashboard. ' +
        'Money values are decimal strings. Errors use application/problem+json. ' +
        'This document is generated from the code: see packages/api_contracts.',
    )
    .setVersion(API_VERSION)
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}
