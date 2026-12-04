import { ApiProperty } from '@nestjs/swagger';
import { IdentityUserResponseDto } from './identity-user.response.dto';

export class AuthResultResponseDto {
  @ApiProperty()
  accessToken!: string;

  @ApiProperty({ type: IdentityUserResponseDto })
  user!: IdentityUserResponseDto;
}
