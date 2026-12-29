import { Global, Module } from "@nestjs/common";
import { JobQueue } from "./job-queue";

/** Lets any module enqueue background jobs. Needs the global DatabaseModule. */
@Global()
@Module({ providers: [JobQueue], exports: [JobQueue] })
export class JobQueueModule {}
