import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {HttpException} from '@nestjs/common';
import type {Request,Response} from 'express';
import {CircuitBreaker,isInfrastructureFailure,RequestConcurrencyMiddleware,safeHttpMessage} from '../src/resilience.js';

test('database circuit opens after bounded infrastructure failures and permits one half-open probe',()=>{
  const circuit=new CircuitBreaker(2,100);
  assert.equal(circuit.canServe(0),true);
  circuit.failure(0);assert.equal(circuit.currentState,'closed');
  circuit.failure(1);assert.equal(circuit.currentState,'open');
  assert.equal(circuit.canServe(50),false);
  assert.equal(circuit.acquireProbe(50),false);
  assert.equal(circuit.acquireProbe(101),true);
  assert.equal(circuit.acquireProbe(102),false);
  circuit.success();assert.equal(circuit.currentState,'closed');assert.equal(circuit.failureCount,0);
});

test('business validation and authorization failures never trip infrastructure classification',()=>{
  assert.equal(isInfrastructureFailure(new HttpException('invalid input',400)),false);
  assert.equal(isInfrastructureFailure(new HttpException('forbidden',403)),false);
  assert.equal(isInfrastructureFailure(Object.assign(new Error('pool timeout'),{code:'P2024'})),true);
  assert.equal(isInfrastructureFailure(Object.assign(new Error('duplicate'),{code:'P2002'})),false);
  assert.equal(safeHttpMessage(500,'SELECT password FROM secrets'), '服务暂时不可用，请稍后重试');
  assert.equal(safeHttpMessage(400,'参数不正确'),'参数不正确');
});

test('concurrency middleware caps work at 250, keeps liveness available and releases each request once',()=>{
  const middleware=new RequestConcurrencyMiddleware();let next=0;
  const response=()=>Object.assign(new EventEmitter(),{
    headers:{} as Record<string,string>,statusCode:200,body:undefined as unknown,
    setHeader(name:string,value:string){this.headers[name]=value;},
    status(code:number){this.statusCode=code;return this;},
    json(body:unknown){this.body=body;return this;},
  });
  const request={path:'/api/messages',url:'/api/messages'} as Request;
  const admitted=Array.from({length:250},()=>response());
  for(const item of admitted)middleware.use(request,item as unknown as Response,()=>{next+=1;});
  assert.equal(next,250);assert.equal(middleware.current,250);

  const denied=response();
  middleware.use(request,denied as unknown as Response,()=>{next+=1;});
  assert.equal(next,250);assert.equal(middleware.current,250);
  assert.equal(denied.statusCode,429);assert.equal(denied.headers['Retry-After'],'2');
  assert.deepEqual(denied.body,{message:'请求较多，请稍后重试'});

  const live=response();
  middleware.use({path:'/api/live',url:'/api/live'} as Request,live as unknown as Response,()=>{next+=1;});
  assert.equal(next,251);assert.equal(middleware.current,250);
  live.emit('finish');live.emit('close');assert.equal(middleware.current,250);

  admitted[0]!.emit('finish');admitted[0]!.emit('close');
  assert.equal(middleware.current,249);
  const replacement=response();
  middleware.use(request,replacement as unknown as Response,()=>{next+=1;});
  assert.equal(next,252);assert.equal(middleware.current,250);
  for(const item of admitted.slice(1)){item.emit('close');item.emit('finish');}
  replacement.emit('close');replacement.emit('finish');
  assert.equal(middleware.current,0);

  const failure=new Error('handler failed');
  const failed=response();
  assert.throws(()=>middleware.use(request,failed as unknown as Response,()=>{throw failure;}),error=>error===failure);
  failed.emit('finish');failed.emit('close');
  assert.equal(middleware.current,0);
});
