import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';
import { createSchemaValidationPipe } from './config/schema-validation.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    logger: new ConsoleLogger({
      json: true,
      redact: [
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
  app.useGlobalPipes(createSchemaValidationPipe());

  const config = new DocumentBuilder()
    .setTitle('BE A1 API')
    .setDescription('API documentation')
    .setVersion('1.0')
    .build();
  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, documentFactory);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
