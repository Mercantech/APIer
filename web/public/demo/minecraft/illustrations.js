(() => {
  const root = "/demo/minecraft/images";
  const mirroredRoot = "/assets/minecraft";
  const paths = window.minecraftTexturePaths || {};
  const textures = {
    items: new Set(paths.items),
    blocks: new Set(paths.blocks),
    entity: new Set(paths.entity),
  };
  const mobAliases = {
    axolotl: "axolotl/axolotl_wild.png",
    donkey: "horse/donkey.png",
    drowned: "zombie/drowned.png",
    elder_guardian: "guardian_elder.png",
    ender_dragon: "enderdragon/dragon.png",
    horse: "horse/horse_brown.png",
    husk: "zombie/husk.png",
    magma_cube: "slime/magmacube.png",
    mooshroom: "cow/red_mooshroom.png",
    mule: "horse/mule.png",
    piglin_brute: "piglin/piglin_brute.png",
    rabbit: "rabbit/brown.png",
    skeleton_horse: "horse/horse_skeleton.png",
    wither_skeleton: "skeleton/wither_skeleton.png",
    zombie_horse: "horse/horse_zombie.png",
    zombified_piglin: "piglin/zombified_piglin.png",
  };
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

  function illustrationFor(kind, name) {
    let file = Object.hasOwn(illustrations, name) ? illustrations[name] : "";
    if (!file && typeof name === "string") {
      if (name.endsWith("_boat") || name.endsWith("_raft")) file = "item-boat";
      else if (name.endsWith("_log") || name.endsWith("_planks")) file = "tile-wood";
      else if (name.endsWith("_leaves")) file = "tile-leaves";
    }

    return `${root}/${file || categories[kind]}.png`;
  }

  function mirroredTexture(group, candidates) {
    const file = candidates.find(name => textures[group].has(name));
    return file ? `${mirroredRoot}/${group}/${file}` : "";
  }

  function mobTexture(name) {
    const alias = Object.hasOwn(mobAliases, name) ? mobAliases[name] : "";
    return mirroredTexture("entity", [`${name}/${name}.png`, `${name}.png`, alias]);
  }

  function textureFor(kind, name) {
    if (!name || name === "air" || kind === "biomes") return "";
    const item = () => mirroredTexture("items", [`${name}.png`]);
    const block = () => mirroredTexture("blocks", [
      `${name}.png`, `${name}_side.png`, `${name}_front.png`, `${name}_top.png`, `${name}_still.png`,
    ]);

    if (kind === "mobs") return mirroredTexture("items", [`${name}_spawn_egg.png`]) || mobTexture(name);
    if (kind === "blocks") return block() || item();
    return item() || block();
  }

  window.minecraftMedia = {
    mobTexture,
    imageAttributes(kind, name) {
      const source = textureFor(kind, name);
      const fallback = illustrationFor(kind, name);
      return source
        ? `src="${source}" data-minecraft-fallback="${fallback}"`
        : `src="${fallback}"`;
    },
  };

  document.addEventListener("error", event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.dataset.minecraftFallback) return;
    const fallback = image.dataset.minecraftFallback;
    delete image.dataset.minecraftFallback;
    image.src = fallback;
  }, true);
})();
