(() => {
  const root = "/demo/minecraft/images";
  const illustrations = {
    apple: "item-apple",
    arrow: "item-arrow",
    bow: "item-bow",
    iron_pickaxe: "item-pick_iron",
    diamond_pickaxe: "item-pick_diamond",
    iron_sword: "item-sword_iron",
    iron_axe: "item-axe_iron",
    iron_shovel: "item-shovel_iron",
    cod: "item-fish",
    coal: "item-ore_coal",
    diamond: "item-ore_diamond",
    gold_ingot: "item-ore_gold",
    iron_ingot: "item-ore_iron",
    emerald: "item-ore_emerald",
    crafting_table: "tile-table",
    dirt: "tile-dirt",
    grass_block: "tile-grass_top",
    stone: "tile-stone",
    sand: "tile-sand",
    snow: "tile-snow",
    snow_block: "tile-snow",
    water: "tile-water",
    glass: "tile-glass",
    furnace: "tile-oven",
    bricks: "tile-brick_red",
  };
  const categories = {
    items: "item-pick_iron",
    blocks: "tile-stone",
    mobs: "mob-skeleton",
    biomes: "tile-grass_top",
    recipes: "tile-table",
  };

  window.minecraftIllustration = function (kind, name) {
    let file = Object.hasOwn(illustrations, name) ? illustrations[name] : "";
    if (!file && typeof name === "string") {
      if (name.endsWith("_boat") || name.endsWith("_raft")) file = "item-boat";
      else if (name.endsWith("_log") || name.endsWith("_planks")) file = "tile-wood";
      else if (name.endsWith("_leaves")) file = "tile-leaves";
    }

    return `${root}/${file || categories[kind]}.png`;
  };
})();
