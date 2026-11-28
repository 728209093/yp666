import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppService } from './app.service.js';
import { AdminController, AdminGuard, AuthController, PublicController, VerifiedUploadGuard } from './app.controller.js';
import { DatabaseService } from './database.service.js';
import { ResilienceController, ResilienceGuard, ResilienceService, RequestConcurrencyMiddleware } from './resilience.js';

@Module({
  controllers:[PublicController,AuthController,AdminController,ResilienceController],
  providers:[
    AppService,DatabaseService,AdminGuard,VerifiedUploadGuard,ResilienceService,RequestConcurrencyMiddleware,
    {provide:APP_GUARD,useClass:ResilienceGuard},
  ],
})
export class AppModule {}
