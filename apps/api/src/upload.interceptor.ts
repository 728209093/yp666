import {HttpException, Injectable, PayloadTooLargeException, type CallHandler, type ExecutionContext, type NestInterceptor} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {AppService} from './app.service.js';
import {maximumBytes,uploadLimitResponse} from './media.js';

/** Read published limits for each upload before accepting its multipart body. */
@Injectable()
export class PublishedUploadInterceptor implements NestInterceptor {
  constructor(private readonly app:AppService) {}
  async intercept(context:ExecutionContext,next:CallHandler) {
    const {limits,messages}=await this.app.uploadPolicy();
    let declaredKind:'image'|'video'|undefined;
    const Interceptor=FileInterceptor('file',{
      limits:{fileSize:maximumBytes(limits),files:1,fields:4,parts:6,fieldSize:8192},
      // MIME only selects the error copy; decoded content determines the real limit.
      fileFilter(_request,file,callback){
        declaredKind=file.mimetype.startsWith('image/')?'image':file.mimetype.startsWith('video/')?'video':undefined;
        callback(null,true);
      },
    });
    try{return await new Interceptor().intercept(context,next);}
    catch(error){
      if(error instanceof HttpException&&error.getStatus()===413)throw new PayloadTooLargeException(uploadLimitResponse(limits,messages,declaredKind));
      throw error;
    }
  }
}
