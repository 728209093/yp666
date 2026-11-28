import {test} from 'node:test';
import assert from 'node:assert/strict';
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

test('concurrency middleware rejects without queueing and releases on finish or close',()=>{
  const middleware=new RequestConcurrencyMiddleware(1);let next=0;let releaseFinish!:()=>void;let releaseClose!:()=>void;
  const response=()=>{const handlers=new Map<string,()=>void>();return {setHeader(){},status(){return this;},json(){return this;},once(name:string,fn:()=>void){handlers.set(name,fn);if(name==='finish')releaseFinish=fn;else releaseClose=fn;}} as unknown as Response;};
  const request={path:'/api/messages',url:'/api/messages'} as unknown as Request;
  middleware.use(request,response(),()=>{next+=1;});
  const denied=response();middleware.use(request,denied,()=>{next+=1;});
  assert.equal(next,1);assert.equal(middleware.current,1);
  releaseFinish();releaseClose();assert.equal(middleware.current,0);
  middleware.use(request,response(),()=>{next+=1;});assert.equal(next,2);releaseClose();assert.equal(middleware.current,0);
});
