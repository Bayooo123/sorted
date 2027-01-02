import { IsOptional, IsString, Length } from 'class-validator';

/** Public waitlist body — see EnoughWaitlistController. */
export class JoinWaitlistDto {
  @IsString()
  @Length(3, 180)
  contact!: string;

  @IsOptional()
  @IsString()
  @Length(0, 100)
  source?: string;
}
