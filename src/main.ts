import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    logger: new ConsoleLogger({
      redact: [
        'email',
        'password',
        'passwordhash',
        'password_hash',
        'code',
        'token',
        'rawtoken',
        'secrethash',
        'secret_hash',
        'link',
      ],
    }),
  });

  app.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('BE A1 API')
    .setDescription('API documentation')
    .setVersion('1.0')
    .build();
  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, documentFactory);

  const configService = app.get(ConfigService);
  await app.listen(configService.getOrThrow<number>('PORT'));
}

await bootstrap();
