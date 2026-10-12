import { SignJWT } from 'jose';
console.log(await new SignJWT({ email: 'chef@choply.test' })
  .setProtectedHeader({ alg: 'HS256' })
  .setSubject('11111111-1111-4111-8111-111111111111')
  .setIssuer('https://local-stack.clerk.test')
  .setIssuedAt().setExpirationTime('2h')
  .sign(new TextEncoder().encode('test-secret-32-chars-minimum!!')));
