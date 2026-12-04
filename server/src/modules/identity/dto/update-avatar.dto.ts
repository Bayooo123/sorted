import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Format (data URI, size cap) is validated in IdentityService, not here — the cap is a business rule, not a shape rule. */
export class UpdateAvatarDto {
  @ApiProperty({ description: 'Data URI, e.g. "data:image/jpeg;base64,..."' })
  @IsString()
  @MinLength(50)
  avatarBase64!: string;
}
