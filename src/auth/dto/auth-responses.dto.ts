import { ApiProperty } from '@nestjs/swagger';

export class ActiveUserResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  id: string;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ enum: ['active'], example: 'active' })
  status: 'active';
}

export enum RegistrationConfirmationMethod {
  Otp = 'otp',
  MagicLink = 'magic_link',
}

export class PendingConfirmationResponseDto {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({
    enum: RegistrationConfirmationMethod,
    example: RegistrationConfirmationMethod.Otp,
  })
  method: RegistrationConfirmationMethod;

  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  attemptId: string;

  @ApiProperty({ example: 600 })
  expiresInSeconds: number;

  @ApiProperty({ example: 60 })
  resendAfterSeconds: number;
}
