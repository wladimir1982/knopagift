import { Module, type DynamicModule } from "@nestjs/common";
import { AddonGroupsService } from "./addon-groups.service";
import { AdminAddonGroupsController } from "./admin-addon-groups.controller";
import { AdminCategoriesController } from "./admin-categories.controller";
import { AdminCollectionsController } from "./admin-collections.controller";
import { AdminProductVariantsController } from "./admin-product-variants.controller";
import { AdminProductsController } from "./admin-products.controller";
import { CategoriesService } from "./categories.service";
import { CollectionsService } from "./collections.service";
import { ProductVariantsService } from "./product-variants.service";
import { ProductsService } from "./products.service";
import {
  STOREFRONT_REVALIDATOR,
  StorefrontCache,
  type StorefrontRevalidator,
} from "./storefront-revalidator";

/** The catalog (#54). Its admin routes are behind the global AdminAuthGuard (ADR-0006). */
@Module({})
export class CatalogModule {
  static forRoot(options: { revalidator: StorefrontRevalidator }): DynamicModule {
    return {
      module: CatalogModule,
      controllers: [
        AdminCategoriesController,
        AdminCollectionsController,
        AdminProductsController,
        AdminProductVariantsController,
        AdminAddonGroupsController,
      ],
      providers: [
        { provide: STOREFRONT_REVALIDATOR, useValue: options.revalidator },
        StorefrontCache,
        CategoriesService,
        CollectionsService,
        ProductsService,
        ProductVariantsService,
        AddonGroupsService,
      ],
    };
  }
}
