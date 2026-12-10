// Feature set: all
import { boot, handler } from './host.ts'

/** Drop these exports into `app/payvora/[[...path]]/route.ts`. Return the Web Response unchanged. */
export async function GET(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function POST(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function PATCH(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function PUT(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function DELETE(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}
