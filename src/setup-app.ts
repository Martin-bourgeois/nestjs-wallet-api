import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Configuration partagée entre l'application et les tests e2e */
export function setupApp(
  app: INestApplication,
  allowedOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
) {
  app.enableCors({ origin: allowedOrigins });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  return app;
}
