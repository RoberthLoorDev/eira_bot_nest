import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateRecordInput,
  PaginatedRecordsResult,
  QueryRecordsRangeInput,
  RecordItem,
  RecordWithCategory,
  SearchRecordsInput,
} from './records.types';

@Injectable()
export class RecordsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createRecord(input: CreateRecordInput): Promise<RecordItem> {
    const row = await this.prisma.record.create({
      data: {
        userId: input.userId,
        categoryId: input.categoryId,
        amount: input.amount,
        description: input.description,
        notes: input.notes ?? null,
        occurredAt: input.occurredAt,
      },
      select: {
        id: true,
        userId: true,
        categoryId: true,
        amount: true,
        description: true,
        occurredAt: true,
        createdAt: true,
      },
    });

    return {
      id: row.id,
      userId: row.userId,
      categoryId: row.categoryId,
      amount: row.amount.toFixed(2),
      description: row.description,
      occurredAt: row.occurredAt,
      createdAt: row.createdAt,
    };
  }

  async findActiveByRange(
    input: QueryRecordsRangeInput,
  ): Promise<RecordWithCategory[]> {
    const rows = await this.prisma.record.findMany({
      where: {
        userId: input.userId,
        isDeleted: false,
        occurredAt: {
          gte: input.startUtc,
          lt: input.endExclusiveUtc,
        },
        ...(input.categoryId ? { categoryId: input.categoryId } : {}),
        ...(input.type ? { category: { type: input.type } } : {}),
      },
      orderBy: { occurredAt: 'desc' },
      select: {
        id: true,
        userId: true,
        categoryId: true,
        amount: true,
        description: true,
        occurredAt: true,
        category: {
          select: {
            name: true,
            type: true,
            emoji: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      categoryType: row.category.type,
      categoryEmoji: row.category.emoji,
      amount: Number(row.amount),
      amountFormatted: row.amount.toFixed(2),
      description: row.description,
      occurredAt: row.occurredAt,
    }));
  }

  async findActiveById(
    userId: string,
    recordId: string,
  ): Promise<RecordWithCategory | null> {
    const row = await this.prisma.record.findFirst({
      where: { id: recordId, userId, isDeleted: false },
      select: {
        id: true,
        userId: true,
        categoryId: true,
        amount: true,
        description: true,
        occurredAt: true,
        category: {
          select: { name: true, type: true, emoji: true },
        },
      },
    });

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      userId: row.userId,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      categoryType: row.category.type,
      categoryEmoji: row.category.emoji,
      amount: Number(row.amount),
      amountFormatted: row.amount.toFixed(2),
      description: row.description,
      occurredAt: row.occurredAt,
    };
  }

  async searchActivePaginated(
    input: SearchRecordsInput,
  ): Promise<PaginatedRecordsResult> {
    const skip = Math.max(0, input.skip ?? 0);
    const take = Math.max(1, input.take ?? 10);
    const trimmedQuery = input.searchQuery?.trim();

    const where = {
      userId: input.userId,
      isDeleted: false,
      ...(trimmedQuery
        ? {
            description: {
              contains: trimmedQuery,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(input.startUtc && input.endExclusiveUtc
        ? {
            occurredAt: {
              gte: input.startUtc,
              lt: input.endExclusiveUtc,
            },
          }
        : {}),
    };

    const [rows, totalCount] = await Promise.all([
      this.prisma.record.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          userId: true,
          categoryId: true,
          amount: true,
          description: true,
          occurredAt: true,
          category: {
            select: { name: true, type: true, emoji: true },
          },
        },
      }),
      this.prisma.record.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        categoryId: row.categoryId,
        categoryName: row.category.name,
        categoryType: row.category.type,
        categoryEmoji: row.category.emoji,
        amount: Number(row.amount),
        amountFormatted: row.amount.toFixed(2),
        description: row.description,
        occurredAt: row.occurredAt,
      })),
      totalCount,
      skip,
      take,
    };
  }

  async updateRecord(
    recordId: string,
    data: {
      amount?: number;
      description?: string;
      categoryId?: string;
      occurredAt?: Date;
    },
  ): Promise<RecordWithCategory> {
    const row = await this.prisma.record.update({
      where: { id: recordId },
      data,
      select: {
        id: true,
        userId: true,
        categoryId: true,
        amount: true,
        description: true,
        occurredAt: true,
        category: {
          select: { name: true, type: true, emoji: true },
        },
      },
    });

    return {
      id: row.id,
      userId: row.userId,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      categoryType: row.category.type,
      categoryEmoji: row.category.emoji,
      amount: Number(row.amount),
      amountFormatted: row.amount.toFixed(2),
      description: row.description,
      occurredAt: row.occurredAt,
    };
  }

  async softDeleteRecord(recordId: string): Promise<void> {
    await this.prisma.record.update({
      where: { id: recordId },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });
  }
}
