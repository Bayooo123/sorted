import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsNumber, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min,
  MinLength, ValidateIf,
} from 'class-validator';

const PHONE = /^\+[1-9]\d{7,14}$/;
const NAIRA_MAX = 20_000_000;

export class ProfileDto {
  @IsIn(['customer', 'designer']) role!: 'customer' | 'designer';
  @IsString() @Length(1, 80) firstName!: string;
  @IsString() @Length(1, 80) surname!: string;
  @IsInt() @Min(18, { message: 'You must be 18 or older. A parent or guardian can order for you.' }) @Max(110) age!: number;
  @IsOptional() @IsIn(['male', 'female', 'both']) shopsFor?: string;

  @ValidateIf((o) => o.role === 'designer') @IsString() @Length(2, 80, { message: 'Enter your brand name' }) brandName?: string;
  @ValidateIf((o) => o.role === 'designer') @IsIn(['male', 'female', 'both'], { message: 'Choose what you sew' }) sews?: string;
  @ValidateIf((o) => o.role === 'designer') @IsString() @Length(2, 80, { message: 'Enter your area, such as Mushin, Lagos' }) area?: string;
  @ValidateIf((o) => o.role === 'designer') @IsString() @Length(5, 300, { message: 'Enter your workshop address' }) address?: string;
}

export class RegisterDto extends ProfileDto {
  @Matches(PHONE, { message: 'Enter a valid phone number' }) phone!: string;
  @IsEmail({}, { message: 'Enter a valid email address' }) email!: string;
  @IsString() @Length(8, 200, { message: 'Password must be at least 8 characters' }) password!: string;
}

export class UpdateMeDto {
  @IsOptional() @IsString() @Length(1, 80) firstName?: string;
  @IsOptional() @IsString() @Length(1, 80) surname?: string;
  @IsOptional() @IsInt() @Min(18) @Max(110) age?: number;
  @IsOptional() @IsString() @Length(2, 80) area?: string;
  @IsOptional() @IsString() @Length(5, 300) address?: string;
  @IsOptional() @IsIn(['male', 'female', 'both']) sews?: string;
  @IsOptional() @IsString() @Length(2, 80) bankName?: string;
  @IsOptional() @Matches(/^\d{10}$/, { message: 'Account number must be 10 digits' }) accountNumber?: string;
  @IsOptional() @IsString() @Length(2, 120) accountName?: string;
  @IsOptional() @IsBoolean() paused?: boolean;
}

export class PhotoDto {
  @IsString() @MinLength(50) dataUri!: string;
}

export class PersonDto {
  @IsString() @Length(1, 80) name!: string;
  @IsIn(['male', 'female']) wearer!: string;
  @IsObject() measurements!: Record<string, number>;
}

export class ItemDto {
  @IsString() @Length(2, 80) name!: string;
  @IsString() @Length(2, 40) category!: string;
  @IsIn(['male', 'female', 'couple', 'kids']) wearer!: string;
  @IsString() @Length(10, 60, { message: 'Add a photo of the clothes' }) photoId!: string;
  @IsInt() @Min(500) @Max(NAIRA_MAX) sewing!: number;
  @IsString() @Length(2, 60) material!: string;
  @IsNumber() @Min(0.5) @Max(100) yards!: number;
  @IsInt() @Min(0) @Max(NAIRA_MAX) materialCost!: number;
  @IsInt() @Min(1) @Max(120) days!: number;
  @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(30, { each: true }) sleeves!: string[];
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(30, { each: true }) colours!: string[];
  @IsOptional() @IsInt() @Min(0) @Max(NAIRA_MAX) cap?: number;
}

export class ItemStatusDto {
  @IsIn(['live', 'hidden']) status!: 'live' | 'hidden';
}

export class CreateOrderDto {
  @IsOptional() @IsString() @MaxLength(60) itemId?: string;
  @IsString() @Length(2, 80) title!: string;
  @IsIn(['male', 'female', 'couple', 'kids']) wearer!: string;
  @IsObject() choices!: Record<string, string>;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) @MaxLength(60, { each: true }) photoIds!: string[];
  @IsString() @MaxLength(60) personId!: string;
  @IsString() @Length(5, 300, { message: 'Enter the delivery address' }) addressText!: string;
  @IsString() @Length(2, 80, { message: 'Enter the delivery area' }) area!: string;
  @Matches(PHONE, { message: 'Enter a valid phone number for the rider' }) contactPhone!: string;
  @IsOptional() @IsISO8601() neededBy?: string;
}

export class PayPlanDto {
  @IsIn(['full', 'part']) plan!: 'full' | 'part';
}

export class TextDto {
  @IsString() @Length(1, 1000) body!: string;
}

export class ReviewDto {
  @IsInt() @Min(1) @Max(5) stars!: number;
  @IsString() @Length(2, 1000, { message: 'Write a few words about it' }) body!: string;
}

export class ComplaintDto {
  @IsOptional() @IsString() @MaxLength(60) orderId?: string;
  @IsString() @Length(2, 60) reason!: string;
  @IsString() @Length(5, 2000, { message: 'Tell us what happened' }) detail!: string;
  @IsIn(['fix', 'remake', 'refund', 'other']) wants!: string;
  @IsOptional() @IsString() @MaxLength(60) photoId?: string;
}

export class AdvanceDto {
  /** The status the caller was looking at — a second tap, or a stale screen, is refused instead of moving the order twice. */
  @IsString() @MaxLength(30) from!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsString() @MaxLength(60) photoId?: string;
}

export class DeclineDto {
  @IsString() @Length(2, 500) reason!: string;
}

export class DelayDto {
  @IsISO8601() arriveBy!: string;
  @IsString() @Length(2, 500) reason!: string;
}

// --- front desk -----------------------------------------------------------

export class DeskDecisionDto {
  @IsIn(['approved', 'rejected', 'live']) status!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class QuoteDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(NAIRA_MAX) material!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(NAIRA_MAX) sewing!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(NAIRA_MAX) delivery!: number;
  /** What the customer pays first if they choose to pay in part. */
  @Type(() => Number) @IsInt() @Min(0) @Max(NAIRA_MAX) deposit!: number;
  /** What the designer is paid. */
  @Type(() => Number) @IsInt() @Min(0) @Max(NAIRA_MAX) designerPay!: number;
  @IsISO8601() arriveBy!: string;
  @IsOptional() @IsString() @MaxLength(60) designerId?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class PaymentDto {
  /** Naira. Negative records a refund. */
  @Type(() => Number) @IsInt() @Min(-NAIRA_MAX) @Max(NAIRA_MAX) amount!: number;
  @IsString() @Length(2, 40) method!: string;
  @IsString() @Length(3, 100, { message: 'Enter the transfer reference' }) reference!: string;
}

export class AssignDto {
  @IsString() @MaxLength(60) designerId!: string;
}

export class SettleDto {
  @IsString() @Length(5, 2000) decision!: string;
}
