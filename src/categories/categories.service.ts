import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { capitalizeFirstLetter } from '../common/text.util';
import { CategoriesRepository } from './categories.repository';
import {
  CategoryItem,
  CategoryTypeValue,
  CreateCategoryInput,
  CreateCategoryResult,
  GroupedCategories,
  UpdateCategoryInput,
  UpdateCategoryResult,
} from './categories.types';

const MAX_CATEGORY_NAME_LENGTH = 100;

@Injectable()
export class CategoriesService {
  constructor(private readonly categoriesRepository: CategoriesRepository) {}

  async listActiveByUser(userId: string): Promise<CategoryItem[]> {
    return this.categoriesRepository.findActiveByUserId(userId);
  }

  async listByUserAndType(
    userId: string,
    type: CategoryTypeValue,
  ): Promise<CategoryItem[]> {
    const categories =
      await this.categoriesRepository.findActiveByUserId(userId);
    return categories.filter((category) => category.type === type);
  }

  async findActiveById(
    userId: string,
    categoryId: string,
  ): Promise<CategoryItem | null> {
    return this.categoriesRepository.findActiveById(userId, categoryId);
  }

  async listGroupedByUser(userId: string): Promise<GroupedCategories> {
    const categories =
      await this.categoriesRepository.findActiveByUserId(userId);

    const grouped: GroupedCategories = {
      gasto: [],
      ingreso: [],
      ahorro: [],
    };

    for (const category of categories) {
      grouped[category.type].push(category);
    }

    return grouped;
  }

  async createForUser(
    input: CreateCategoryInput,
  ): Promise<CreateCategoryResult> {
    const trimmedName = capitalizeFirstLetter(input.name);

    if (trimmedName.length === 0) {
      return { ok: false, reason: 'invalid_name' };
    }

    if (trimmedName.length > MAX_CATEGORY_NAME_LENGTH) {
      return { ok: false, reason: 'name_too_long' };
    }

    const existing =
      await this.categoriesRepository.findActiveByNameInsensitive(
        input.userId,
        trimmedName,
      );

    if (existing) {
      return { ok: false, reason: 'duplicate' };
    }

    try {
      const category = await this.categoriesRepository.createCategory({
        userId: input.userId,
        name: trimmedName,
        type: input.type,
        emoji: input.emoji,
      });

      return { ok: true, category };
    } catch (error: unknown) {
      // Handle race conditions against the case-sensitive unique constraint.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { ok: false, reason: 'duplicate' };
      }
      throw error;
    }
  }

  async updateForUser(
    input: UpdateCategoryInput,
  ): Promise<UpdateCategoryResult> {
    const existing = await this.categoriesRepository.findActiveById(
      input.userId,
      input.categoryId,
    );
    if (!existing) {
      return { ok: false, reason: 'not_found' };
    }

    const updateData: { name?: string; type?: CategoryTypeValue } = {};

    if (input.name !== undefined) {
      const trimmedName = capitalizeFirstLetter(input.name);
      if (trimmedName.length === 0) {
        return { ok: false, reason: 'invalid_name' };
      }
      if (trimmedName.length > MAX_CATEGORY_NAME_LENGTH) {
        return { ok: false, reason: 'name_too_long' };
      }

      const duplicate =
        await this.categoriesRepository.findActiveByNameInsensitive(
          input.userId,
          trimmedName,
        );
      if (duplicate && duplicate.id !== existing.id) {
        return { ok: false, reason: 'duplicate' };
      }
      updateData.name = trimmedName;
    }

    if (input.type !== undefined) {
      updateData.type = input.type;
    }

    if (updateData.name === undefined && updateData.type === undefined) {
      return { ok: false, reason: 'no_changes' };
    }

    try {
      const updated = await this.categoriesRepository.updateCategory(
        existing.id,
        updateData,
      );
      return { ok: true, category: updated };
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { ok: false, reason: 'duplicate' };
      }
      throw error;
    }
  }
}
