import {
  Body,
  Controller,
  HttpStatus,
  Inject,
  Post,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiRegister } from './auth.swagger.js';
import {
  ActiveUserResponseDto,
  PendingConfirmationResponseDto,
} from './dto/auth-responses.dto.js';
import { type RegisterDto, registerSchema } from './dto/register.dto.js';
import { AuthService } from './services/auth.service.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('/register')
  @ApiRegister()
  async register(
    @Body({ schema: registerSchema }) registerDto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<
    ActiveUserResponseDto | PendingConfirmationResponseDto | undefined
  > {
    const result = await this.authService.register(registerDto);

    const resStatusCode =
      'confirmationRequired' in result
        ? HttpStatus.ACCEPTED
        : HttpStatus.CREATED;

    res.status(resStatusCode);

    return result;
  }
}
