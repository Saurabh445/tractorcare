import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp, initializeApp } from './app.setup.js';
import { NodeEnv, type EnvironmentVariables } from './config/env.validation.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);

  const production = config.getOrThrow('NODE_ENV') === NodeEnv.Production;
  configureApp(app, { swaggerUi: !production });
  await initializeApp(app);

  const host = config.getOrThrow<string>('BACKEND_HOST');
  const port = config.getOrThrow<number>('BACKEND_PORT');
  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`API listening on http://${host}:${port}  (health: /health, /health/ready)`);
  if (!production) logger.log(`API explorer: http://${host}:${port}/api/docs`);
}

await bootstrap();
