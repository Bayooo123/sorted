import { IsEmail } from 'class-validator';

export class MigrateToTransactPayByEmailDto {
  @IsEmail()
  email!: string;
}
