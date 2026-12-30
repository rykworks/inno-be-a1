import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ResponseMessage } from '../common/decorators/response-message.decorator.js';
import {
  ApiConfirmRegistration,
  ApiRegister,
  ApiResendConfirmRegistration,
} from './auth.swagger.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
} from './dto/auth-responses.dto.js';
import {
  type ConfirmRegistrationDto,
  confirmRegistrationSchema,
  type RegisterDto,
  registerSchema,
  type ResendConfirmationDto,
  resendConfirmationSchema,
} from './dto/register.dto.js';
import { AuthService } from './services/auth.service.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('/register')
  @ResponseMessage({
    [HttpStatus.CREATED]: 'User registered successfully',
    [HttpStatus.ACCEPTED]: 'Registration confirmation required',
  })
  @ApiRegister()
  async register(
    @Body({ schema: registerSchema }) registerDto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ActiveUserResponseDto | PendingConfirmationResponseDto> {
    const result = await this.authService.register(registerDto);

    const confirmationRequired = 'confirmationRequired' in result;

    res.status(confirmationRequired ? HttpStatus.ACCEPTED : HttpStatus.CREATED);

    return result;
  }

  @Post('/register/confirm')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Registration confirmed successfully')
  @ApiConfirmRegistration()
  async confirmRegistration(
    @Body({ schema: confirmRegistrationSchema })
    confirmRegistrationDto: ConfirmRegistrationDto,
  ): Promise<ActiveUserResponseDto> {
    return this.authService.confirmRegistration(confirmRegistrationDto);
  }

  @Post('/register/resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ResponseMessage('Confirmation token has been resent')
  @ApiResendConfirmRegistration()
  async resendConfirmationRegistration(
    @Body({ schema: resendConfirmationSchema })
    resendConfirmRegistrationDto: ResendConfirmationDto,
  ): Promise<PendingConfirmationResponseDto> {
    return this.authService.resendConfirmationRegistration(
      resendConfirmRegistrationDto,
    );
  }
}
