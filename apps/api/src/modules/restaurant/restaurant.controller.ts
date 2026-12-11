import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Audited, RequirePermissions } from "../../common/decorators/index.js";
import { zodPipe } from "../../common/pipes/zod-validation.pipe.js";
import {
  CreateKitchenStationSchema,
  ListKitchenStationsSchema,
  SetKitchenStationSchema,
  UpdateKitchenStationSchema,
  type CreateKitchenStationDto,
  type ListKitchenStationsDto,
  type SetKitchenStationDto,
  type UpdateKitchenStationDto,
  CreateModifierGroupSchema,
  SetProductModifierGroupsSchema,
  UpdateModifierGroupSchema,
  UpdateRestaurantSettingsSchema,
  type CreateModifierGroupDto,
  type SetProductModifierGroupsDto,
  type UpdateModifierGroupDto,
  type UpdateRestaurantSettingsDto,
} from "./dto.js";
import {
  ArrangeDiningTablesSchema,
  CreateDiningAreaSchema,
  CreateDiningTableSchema,
  ListFloorSchema,
  UpdateDiningAreaSchema,
  UpdateDiningTableSchema,
  type ArrangeDiningTablesDto,
  type CreateDiningAreaDto,
  type CreateDiningTableDto,
  type ListFloorDto,
  type UpdateDiningAreaDto,
  type UpdateDiningTableDto,
} from "./floor-dto.js";
import { FloorService } from "./floor.service.js";
import {
  ListRecipeItemsSchema,
  ListWasteSchema,
  RecipeOwnerKindSchema,
  RecordWasteSchema,
  SetRecipeSchema,
  type ListRecipeItemsDto,
  type ListWasteDto,
  type RecipeOwnerKind,
  type RecordWasteDto,
  type SetRecipeDto,
} from "./recipes-dto.js";
import { RecipesService } from "./recipes.service.js";
import { KitchenService } from "./kitchen.service.js";
import { MenuService } from "./menu.service.js";
import { RestaurantSettingsService } from "./restaurant-settings.service.js";

@ApiTags("restaurant")
@Controller("restaurant")
export class RestaurantController {
  constructor(
    private readonly settings: RestaurantSettingsService,
    private readonly menu: MenuService,
    private readonly kitchen: KitchenService,
    private readonly floorPlan: FloorService,
    private readonly recipes: RecipesService,
  ) {}

  @Get("recipes")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "Dishes and options a recipe can be written for, with how many ingredients each has" })
  recipeItems(@Query(zodPipe(ListRecipeItemsSchema)) query: ListRecipeItemsDto) {
    return this.recipes.items(query);
  }

  @Get("recipes/ingredients")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "Stocked products that can go into a recipe" })
  recipeIngredients(@Query(zodPipe(ListRecipeItemsSchema)) query: ListRecipeItemsDto) {
    return this.recipes.ingredients(query);
  }

  @Get("recipes/:kind/:id")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "A dish's or an option's recipe, costed at list purchase prices" })
  getRecipe(@Param("kind", zodPipe(RecipeOwnerKindSchema)) kind: RecipeOwnerKind, @Param("id", ParseUUIDPipe) id: string) {
    return this.recipes.get(kind, id);
  }

  @Put("recipes/:kind/:id")
  @RequirePermissions("restaurant:manage")
  @Audited("recipe_components", "update")
  @ApiOperation({ summary: "Replace a dish's or an option's recipe. An empty list removes it." })
  setRecipe(
    @Param("kind", zodPipe(RecipeOwnerKindSchema)) kind: RecipeOwnerKind,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(zodPipe(SetRecipeSchema)) dto: SetRecipeDto,
  ) {
    return this.recipes.set(kind, id, dto);
  }

  @Get("waste/items")
  @RequirePermissions("inventory:adjust")
  @ApiOperation({ summary: "What can be written off: dishes with a recipe, and stocked ingredients" })
  wasteItems(@Query(zodPipe(ListRecipeItemsSchema)) query: ListRecipeItemsDto) {
    return this.recipes.wasteItems(query);
  }

  @Get("waste")
  @RequirePermissions("inventory:read")
  @ApiOperation({ summary: "Recent kitchen waste at a branch, newest first" })
  waste(@Query(zodPipe(ListWasteSchema)) query: ListWasteDto) {
    return this.recipes.waste(query);
  }

  @Post("waste")
  @RequirePermissions("inventory:adjust")
  @Audited("inventory_transactions", "create")
  @ApiOperation({ summary: "Write off food thrown away: a dish's ingredients, or an ingredient itself" })
  recordWaste(@Body(zodPipe(RecordWasteSchema)) dto: RecordWasteDto) {
    return this.recipes.recordWaste(dto);
  }

  @Get("settings")
  @RequirePermissions("settings:read")
  @ApiOperation({ summary: "The restaurant module's settings, and whether the plan includes it" })
  getSettings() {
    return this.settings.get();
  }

  @Patch("settings")
  @RequirePermissions("settings:write")
  @Audited("tenants", "update")
  @ApiOperation({ summary: "Switch the restaurant module on or off, and change its settings" })
  updateSettings(@Body(zodPipe(UpdateRestaurantSettingsSchema)) dto: UpdateRestaurantSettingsDto) {
    return this.settings.update(dto);
  }

  @Get("modifier-groups")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "List modifier groups with their choices" })
  listGroups() {
    return this.menu.listGroups();
  }

  @Post("modifier-groups")
  @RequirePermissions("restaurant:manage")
  @Audited("modifier_groups", "create")
  @ApiOperation({ summary: "Create a modifier group" })
  createGroup(@Body(zodPipe(CreateModifierGroupSchema)) dto: CreateModifierGroupDto) {
    return this.menu.createGroup(dto);
  }

  @Patch("modifier-groups/:id")
  @RequirePermissions("restaurant:manage")
  @Audited("modifier_groups", "update")
  @ApiOperation({ summary: "Edit a modifier group; `modifiers` replaces its list" })
  updateGroup(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(UpdateModifierGroupSchema)) dto: UpdateModifierGroupDto) {
    return this.menu.updateGroup(id, dto);
  }

  @Delete("modifier-groups/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("restaurant:manage")
  @Audited("modifier_groups", "delete")
  @ApiOperation({ summary: "Retire a modifier group and take it off every dish" })
  removeGroup(@Param("id", ParseUUIDPipe) id: string) {
    return this.menu.removeGroup(id);
  }

  @Get("products/:productId/modifier-groups")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "The modifier groups a dish offers, in order" })
  productGroups(@Param("productId", ParseUUIDPipe) productId: string) {
    return this.menu.productGroups(productId);
  }

  /**
   * `sale:create`, not `restaurant:manage`: whoever rings up the dish has to
   * see its options, and seeing them grants nothing — prices are checked again
   * when the sale arrives.
   */
  @Get("products/:productId/options")
  @RequirePermissions("sale:create")
  @ApiOperation({ summary: "The options a dish offers at the counter, with their prices" })
  productOptions(@Param("productId", ParseUUIDPipe) productId: string) {
    return this.menu.productOptions(productId);
  }

  @Put("products/:productId/modifier-groups")
  @RequirePermissions("restaurant:manage")
  @Audited("product_modifier_groups", "update")
  @ApiOperation({ summary: "Set the modifier groups a dish offers, in order" })
  setProductGroups(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body(zodPipe(SetProductModifierGroupsSchema)) dto: SetProductModifierGroupsDto,
  ) {
    return this.menu.setProductGroups(productId, dto);
  }

  // --- kitchen stations and routing ------------------------------------------

  @Get("kitchen-stations")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "Kitchen stations and their printers, per branch" })
  listStations(@Query(zodPipe(ListKitchenStationsSchema)) query: ListKitchenStationsDto) {
    return this.kitchen.listStations(query);
  }

  @Post("kitchen-stations")
  @RequirePermissions("restaurant:manage")
  @Audited("kitchen_stations", "create")
  @ApiOperation({ summary: "Add a kitchen station at a branch" })
  createStation(@Body(zodPipe(CreateKitchenStationSchema)) dto: CreateKitchenStationDto) {
    return this.kitchen.createStation(dto);
  }

  @Patch("kitchen-stations/:id")
  @RequirePermissions("restaurant:manage")
  @Audited("kitchen_stations", "update")
  @ApiOperation({ summary: "Change a station's name, printer, paper or copies" })
  updateStation(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(UpdateKitchenStationSchema)) dto: UpdateKitchenStationDto) {
    return this.kitchen.updateStation(id, dto);
  }

  @Delete("kitchen-stations/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("restaurant:manage")
  @Audited("kitchen_stations", "delete")
  @ApiOperation({ summary: "Remove a kitchen station" })
  removeStation(@Param("id", ParseUUIDPipe) id: string) {
    return this.kitchen.removeStation(id);
  }

  @Get("kitchen-routing")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "Which station each category's dishes print at" })
  routing() {
    return this.kitchen.routing();
  }

  @Put("kitchen-routing/categories/:id")
  @RequirePermissions("restaurant:manage")
  @Audited("categories", "update")
  @ApiOperation({ summary: "Send a category's dishes to a station, or nowhere" })
  setCategoryStation(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(SetKitchenStationSchema)) dto: SetKitchenStationDto) {
    return this.kitchen.setCategoryStation(id, dto);
  }

  @Get("products/:productId/kitchen-station")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "A dish's own station, if it overrides its category's" })
  productStation(@Param("productId", ParseUUIDPipe) productId: string) {
    return this.kitchen.productStation(productId);
  }

  @Put("products/:productId/kitchen-station")
  @RequirePermissions("restaurant:manage")
  @Audited("products", "update")
  @ApiOperation({ summary: "Send one dish to a station other than its category's" })
  setProductStation(@Param("productId", ParseUUIDPipe) productId: string, @Body(zodPipe(SetKitchenStationSchema)) dto: SetKitchenStationDto) {
    return this.kitchen.setProductStation(productId, dto);
  }

  // --- floor plan ----------------------------------------------------------

  @Get("floor")
  @RequirePermissions("restaurant:manage")
  @ApiOperation({ summary: "A branch's dining areas and tables, with how many bills are open on each" })
  floor(@Query(zodPipe(ListFloorSchema)) query: ListFloorDto) {
    return this.floorPlan.floor(query);
  }

  @Post("floor/areas")
  @RequirePermissions("restaurant:manage")
  @Audited("dining_areas", "create")
  @ApiOperation({ summary: "Add a dining area, e.g. Terrace" })
  createArea(@Body(zodPipe(CreateDiningAreaSchema)) dto: CreateDiningAreaDto) {
    return this.floorPlan.createArea(dto);
  }

  @Patch("floor/areas/:id")
  @RequirePermissions("restaurant:manage")
  @Audited("dining_areas", "update")
  @ApiOperation({ summary: "Rename, reorder or hide a dining area" })
  updateArea(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(UpdateDiningAreaSchema)) dto: UpdateDiningAreaDto) {
    return this.floorPlan.updateArea(id, dto);
  }

  @Delete("floor/areas/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("restaurant:manage")
  @Audited("dining_areas", "delete")
  @ApiOperation({ summary: "Remove a dining area; its tables stay, unassigned" })
  removeArea(@Param("id", ParseUUIDPipe) id: string) {
    return this.floorPlan.removeArea(id);
  }

  @Post("floor/tables")
  @RequirePermissions("restaurant:manage")
  @Audited("dining_tables", "create")
  @ApiOperation({ summary: "Add a table to the floor plan" })
  createTable(@Body(zodPipe(CreateDiningTableSchema)) dto: CreateDiningTableDto) {
    return this.floorPlan.createTable(dto);
  }

  @Put("floor/tables/arrangement")
  @RequirePermissions("restaurant:manage")
  @Audited("dining_tables", "update")
  @ApiOperation({ summary: "Save the positions of tables moved on the plan" })
  arrangeTables(@Body(zodPipe(ArrangeDiningTablesSchema)) dto: ArrangeDiningTablesDto) {
    return this.floorPlan.arrangeTables(dto);
  }

  @Patch("floor/tables/:id")
  @RequirePermissions("restaurant:manage")
  @Audited("dining_tables", "update")
  @ApiOperation({ summary: "Rename, resize, move or hide a table" })
  updateTable(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(UpdateDiningTableSchema)) dto: UpdateDiningTableDto) {
    return this.floorPlan.updateTable(id, dto);
  }

  @Delete("floor/tables/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("restaurant:manage")
  @Audited("dining_tables", "delete")
  @ApiOperation({ summary: "Remove a table; refused while a bill is open on it" })
  removeTable(@Param("id", ParseUUIDPipe) id: string) {
    return this.floorPlan.removeTable(id);
  }
}
