import type { DietaryType, RestaurantFoodType } from '../types/domain';

export interface FoodTypeVisualOption {
  id: RestaurantFoodType;
  label: string;
  shortLabel: string;
  subtitle: string;
  menuSummary: string;
  imageUrl: string;
}

export interface MasterMenuCategory {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
}

export interface MasterMenuDish {
  id: string;
  categoryId: string;
  name: string;
  dietaryType: DietaryType;
  description: string;
  prepTimeMinutes: number;
  imageUrl: string;
  /** True for commonly served veg accompaniments (rotis, rice, dal, drinks) included in Non-Veg starter templates */
  includeInNonVegTemplate?: boolean;
}

export const FOOD_TYPE_IMAGES = {
  pure_veg: '/src/assets/images/foodtype_pure_veg_thali_1796534841771.jpg',
  non_veg: '/src/assets/images/foodtype_non_veg_feast_1796534844342.jpg',
  both: '/src/assets/images/foodtype_both_indian_spread_1796534844108.jpg',
} as const;

export const FOOD_TYPE_OPTIONS: FoodTypeVisualOption[] = [
  {
    id: 'pure_veg',
    label: 'Pure Veg',
    shortLabel: 'Pure Veg',
    subtitle: '100% vegetarian kitchen — Maharashtrian, Paneer, Dal, Rice, Roti, Snacks & Desserts',
    menuSummary: 'Pre-loads 70 vegetarian draft dishes across 7 categories (zero non-veg items)',
    imageUrl: FOOD_TYPE_IMAGES.pure_veg,
  },
  {
    id: 'non_veg',
    label: 'Non-Veg',
    shortLabel: 'Non-Veg',
    subtitle: 'Chicken, Mutton, Egg & Seafood specialties paired with Roti, Rice & Beverages',
    menuSummary: 'Pre-loads Non-Veg mains & Chinese plus essential Roti, Rice, Dal & Beverage sides',
    imageUrl: FOOD_TYPE_IMAGES.non_veg,
  },
  {
    id: 'both',
    label: 'Both Veg & Non-Veg',
    shortLabel: 'Veg & Non-Veg',
    subtitle: 'Complete Indian family dining with clearly separated Vegetarian & Non-Veg categories',
    menuSummary: 'Pre-loads all 87 Indian restaurant draft dishes across all 8 curated categories',
    imageUrl: FOOD_TYPE_IMAGES.both,
  },
];

export function normalizeRestaurantFoodType(raw?: string | null): RestaurantFoodType | null {
  const cleaned = (raw || '').trim().toLowerCase();
  if (cleaned === 'pure_veg' || cleaned === 'pure veg' || cleaned === 'veg') return 'pure_veg';
  if (cleaned === 'non_veg' || cleaned === 'non-veg' || cleaned === 'nonveg') return 'non_veg';
  if (cleaned === 'both' || cleaned === 'both veg & non-veg' || cleaned === 'veg_and_non_veg') {
    return 'both';
  }
  return null;
}

export function formatRestaurantFoodTypeLabel(foodType?: RestaurantFoodType | string | null): string {
  const normalized = normalizeRestaurantFoodType(foodType);
  if (normalized === 'pure_veg') return 'Pure Veg';
  if (normalized === 'non_veg') return 'Non-Veg';
  if (normalized === 'both') return 'Both Veg & Non-Veg';
  return 'Both Veg & Non-Veg';
}

export const MASTER_MENU_CATEGORIES: MasterMenuCategory[] = [
  {
    id: 'cat_maharashtrian',
    name: 'Maharashtrian Special',
    description: 'Authentic regional Maharashtra gravies, bhakri combos & street-style classics',
    sortOrder: 1,
  },
  {
    id: 'cat_paneer_veg',
    name: 'Paneer & Veg Special',
    description: 'Rich cottage cheese curries, handi preparations & slow-simmered Indian dals',
    sortOrder: 2,
  },
  {
    id: 'cat_rice_khichdi',
    name: 'Rice & Khichdi',
    description: 'Fragrant basmati rice preparations, veg biryani & comforting ghee khichdi',
    sortOrder: 3,
  },
  {
    id: 'cat_roti_bread',
    name: 'Roti & Bread',
    description: 'Freshly made tawa chapatis, jowar/bajra bhakri & clay-oven tandoori breads',
    sortOrder: 4,
  },
  {
    id: 'cat_non_veg',
    name: 'Non-Veg Special',
    description: 'Signature chicken, mutton, egg & coastal fish curries and tandoor grills',
    sortOrder: 5,
  },
  {
    id: 'cat_breakfast_snacks',
    name: 'Breakfast & Snacks',
    description: 'All-day Indian breakfast plates, South Indian tiffins & crispy tea-time snacks',
    sortOrder: 6,
  },
  {
    id: 'cat_chinese',
    name: 'Chinese',
    description: 'Wok-tossed Indo-Chinese noodles, fried rice & crispy spicy starters',
    sortOrder: 7,
  },
  {
    id: 'cat_beverages_desserts',
    name: 'Beverages & Desserts',
    description: 'Hot chai, filter coffee, cooling coolers & traditional Indian sweets',
    sortOrder: 8,
  },
];

const dishImg = (id: string) => `/src/assets/images/menu/${id}.jpg`;

/**
 * Reusable Ready-Made Indian Food Database (87 authentic dishes across 8 categories).
 * IMPORTANT: Intentionally carries NO fixed default price — each hotel sets its own prices
 * before activating dishes on its live Customer QR Menu.
 */
export const MASTER_MENU_DISHES: MasterMenuDish[] = [
  // A. Maharashtrian Special (14)
  {
    id: 'sev-bhaji',
    categoryId: 'cat_maharashtrian',
    name: 'Sev Bhaji',
    dietaryType: 'veg',
    description: 'Spicy Khandeshi onion-coconut masala gravy topped generously with thick crispy besan sev.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('sev-bhaji'),
  },
  {
    id: 'shevga-bhaji',
    categoryId: 'cat_maharashtrian',
    name: 'Shevga Bhaji',
    dietaryType: 'veg',
    description: 'Tender drumsticks simmered in roasted peanut, coconut & goda masala Maharashtrian rassa.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('shevga-bhaji'),
  },
  {
    id: 'bharli-vangi',
    categoryId: 'cat_maharashtrian',
    name: 'Bharli Vangi',
    dietaryType: 'veg',
    description: 'Baby brinjals stuffed with roasted peanut, sesame, dry coconut & aromatic kala masala.',
    prepTimeMinutes: 16,
    imageUrl: dishImg('bharli-vangi'),
  },
  {
    id: 'pithla-bhakri',
    categoryId: 'cat_maharashtrian',
    name: 'Pithla Bhakri',
    dietaryType: 'veg',
    description: 'Velvety garlic-tempered gram flour curry served piping hot with handmade bhakri & thecha.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('pithla-bhakri'),
  },
  {
    id: 'zunka-bhakri',
    categoryId: 'cat_maharashtrian',
    name: 'Zunka Bhakri',
    dietaryType: 'veg',
    description: 'Rustic spiced dry besan scramble cooked with caramelized onions, served with bhakri.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('zunka-bhakri'),
  },
  {
    id: 'vangyache-bharit',
    categoryId: 'cat_maharashtrian',
    name: 'Vangyache Bharit',
    dietaryType: 'veg',
    description: 'Flame-roasted smoky eggplant mash tempered with green chillies, garlic, peanuts & coriander.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('vangyache-bharit'),
  },
  {
    id: 'matki-usal',
    categoryId: 'cat_maharashtrian',
    name: 'Matki Usal',
    dietaryType: 'veg',
    description: 'Sprouted moth beans cooked in tangy spiced tomato-onion gravy garnished with fresh coriander.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('matki-usal'),
  },
  {
    id: 'misal-pav',
    categoryId: 'cat_maharashtrian',
    name: 'Misal Pav',
    dietaryType: 'veg',
    description: 'Fiery Puneri-Kolhapuri sprouted usal with spicy tarri, farsan, onion, lemon & buttered pav.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('misal-pav'),
  },
  {
    id: 'pav-bhaji',
    categoryId: 'cat_maharashtrian',
    name: 'Pav Bhaji',
    dietaryType: 'veg',
    description: 'Buttery slow-mashed vegetable bhaji finished with Amul butter & served with toasted ladi pav.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('pav-bhaji'),
  },
  {
    id: 'veg-kolhapuri',
    categoryId: 'cat_maharashtrian',
    name: 'Veg Kolhapuri',
    dietaryType: 'veg',
    description: 'Mixed seasonal vegetables simmered in bold red Kolhapuri coconut-chilli spice paste.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('veg-kolhapuri'),
  },
  {
    id: 'mix-veg',
    categoryId: 'cat_maharashtrian',
    name: 'Mix Veg',
    dietaryType: 'veg',
    description: 'Garden-fresh cauliflower, carrots, beans & peas tossed in homestyle onion-tomato masala.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('mix-veg'),
  },
  {
    id: 'bhendi-masala',
    categoryId: 'cat_maharashtrian',
    name: 'Bhendi Masala',
    dietaryType: 'veg',
    description: 'Crisp stir-fried okra finished with tangy tomato, caramelized onions & roasted cumin.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('bhendi-masala'),
  },
  {
    id: 'aloo-mutter',
    categoryId: 'cat_maharashtrian',
    name: 'Aloo Mutter',
    dietaryType: 'veg',
    description: 'Comforting potato cubes and sweet green peas cooked in spiced tomato-ginger gravy.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('aloo-mutter'),
  },
  {
    id: 'chana-masala',
    categoryId: 'cat_maharashtrian',
    name: 'Chana Masala',
    dietaryType: 'veg',
    description: 'Slow-cooked kabuli chickpeas in tangy Punjabi-style onion, tomato & roasted spice gravy.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('chana-masala'),
  },

  // B. Paneer & Veg Special (11)
  {
    id: 'paneer-butter-masala',
    categoryId: 'cat_paneer_veg',
    name: 'Paneer Butter Masala',
    dietaryType: 'veg',
    description: 'Soft malai paneer cubes simmered in rich velvety tomato-cashew butter gravy with kasuri methi.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('paneer-butter-masala'),
  },
  {
    id: 'paneer-tikka-masala',
    categoryId: 'cat_paneer_veg',
    name: 'Paneer Tikka Masala',
    dietaryType: 'veg',
    description: 'Char-grilled smoky paneer tikka folded into spiced onion-tomato restaurant gravy.',
    prepTimeMinutes: 16,
    imageUrl: dishImg('paneer-tikka-masala'),
  },
  {
    id: 'kadai-paneer',
    categoryId: 'cat_paneer_veg',
    name: 'Kadai Paneer',
    dietaryType: 'veg',
    description: 'Cottage cheese tossed with crunchy capsicum, onion petals & freshly pounded kadai masala.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('kadai-paneer'),
  },
  {
    id: 'palak-paneer',
    categoryId: 'cat_paneer_veg',
    name: 'Palak Paneer',
    dietaryType: 'veg',
    description: 'Fresh blanched spinach puree tempered with golden garlic & finished with soft paneer cubes.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('palak-paneer'),
  },
  {
    id: 'paneer-bhurji',
    categoryId: 'cat_paneer_veg',
    name: 'Paneer Bhurji',
    dietaryType: 'veg',
    description: 'Grated cottage cheese sautéed with finely diced onions, tomatoes, green chillies & butter.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('paneer-bhurji'),
  },
  {
    id: 'veg-handi',
    categoryId: 'cat_paneer_veg',
    name: 'Veg Handi',
    dietaryType: 'veg',
    description: 'Assorted vegetables slow-cooked in creamy brown-onion & cashew gravy served in traditional handi.',
    prepTimeMinutes: 16,
    imageUrl: dishImg('veg-handi'),
  },
  {
    id: 'veg-kadai',
    categoryId: 'cat_paneer_veg',
    name: 'Veg Kadai',
    dietaryType: 'veg',
    description: 'Mixed vegetables & bell peppers cooked in aromatic coriander-seed & red chilli kadai gravy.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('veg-kadai'),
  },
  {
    id: 'dal-fry',
    categoryId: 'cat_paneer_veg',
    name: 'Dal Fry',
    dietaryType: 'veg',
    description: 'Yellow toor & moong lentils sautéed with onions, tomatoes, ginger & clarified ghee.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('dal-fry'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'dal-tadka',
    categoryId: 'cat_paneer_veg',
    name: 'Dal Tadka',
    dietaryType: 'veg',
    description: 'Creamy yellow lentils topped with a sizzling tempering of desi ghee, cumin, garlic & whole red chillies.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('dal-tadka'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'dal-makhani',
    categoryId: 'cat_paneer_veg',
    name: 'Dal Makhani',
    dietaryType: 'veg',
    description: 'Overnight slow-simmered black urad lentils enriched with butter, cream & mild whole spices.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('dal-makhani'),
  },
  {
    id: 'shev-bhaji',
    categoryId: 'cat_paneer_veg',
    name: 'Shev Bhaji',
    dietaryType: 'veg',
    description: 'Dhaba-style spiced tomato-onion curry crowned with crisp golden shev just before serving.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('shev-bhaji'),
  },

  // C. Rice & Khichdi (9)
  {
    id: 'plain-rice',
    categoryId: 'cat_rice_khichdi',
    name: 'Plain Rice',
    dietaryType: 'veg',
    description: 'Light, fluffy boiled rice that pairs seamlessly with homestyle dals & curries.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('plain-rice'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'jeera-rice',
    categoryId: 'cat_rice_khichdi',
    name: 'Jeera Rice',
    dietaryType: 'veg',
    description: 'Fragrant long-grain basmati rice tempered with roasted cumin seeds, ghee & coriander.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('jeera-rice'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'steam-rice',
    categoryId: 'cat_rice_khichdi',
    name: 'Steam Rice',
    dietaryType: 'veg',
    description: 'Aromatic steamed aged basmati rice served hot and fluffy.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('steam-rice'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'masala-rice',
    categoryId: 'cat_rice_khichdi',
    name: 'Masala Rice',
    dietaryType: 'veg',
    description: 'Maharashtrian-style spiced masale bhat cooked with whole spices, peanuts & fresh vegetables.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('masala-rice'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'veg-pulao',
    categoryId: 'cat_rice_khichdi',
    name: 'Veg Pulao',
    dietaryType: 'veg',
    description: 'Mildly spiced basmati rice tossed with green peas, carrots, beans & golden cashews.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('veg-pulao'),
  },
  {
    id: 'veg-biryani',
    categoryId: 'cat_rice_khichdi',
    name: 'Veg Biryani',
    dietaryType: 'veg',
    description: 'Layered saffron basmati rice slow-cooked on dum with spiced vegetables, mint & fried onions.',
    prepTimeMinutes: 18,
    imageUrl: dishImg('veg-biryani'),
  },
  {
    id: 'dal-khichdi',
    categoryId: 'cat_rice_khichdi',
    name: 'Dal Khichdi',
    dietaryType: 'veg',
    description: 'Wholesome comfort bowl of soft rice & yellow lentils finished with garlic-jeera ghee tadka.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('dal-khichdi'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'masala-khichdi',
    categoryId: 'cat_rice_khichdi',
    name: 'Masala Khichdi',
    dietaryType: 'veg',
    description: 'Spiced vegetable dal khichdi tempered with curry leaves, mustard & fragrant desi ghee.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('masala-khichdi'),
  },
  {
    id: 'curd-rice',
    categoryId: 'cat_rice_khichdi',
    name: 'Curd Rice',
    dietaryType: 'veg',
    description: 'Cooling creamy yoghurt rice topped with mustard seeds, curry leaves & pomegranate.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('curd-rice'),
    includeInNonVegTemplate: true,
  },

  // D. Roti & Bread (9)
  {
    id: 'chapati',
    categoryId: 'cat_roti_bread',
    name: 'Chapati',
    dietaryType: 'veg',
    description: 'Soft whole-wheat tawa phulka brushed lightly with pure ghee.',
    prepTimeMinutes: 6,
    imageUrl: dishImg('chapati'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'bhakri',
    categoryId: 'cat_roti_bread',
    name: 'Bhakri',
    dietaryType: 'veg',
    description: 'Traditional hand-patted Maharashtrian jowar / bajra flatbread roasted on open flame.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('bhakri'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'tandoori-roti',
    categoryId: 'cat_roti_bread',
    name: 'Tandoori Roti',
    dietaryType: 'veg',
    description: 'Crisp whole-wheat flatbread baked fresh on the hot walls of a charcoal clay tandoor.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('tandoori-roti'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'butter-roti',
    categoryId: 'cat_roti_bread',
    name: 'Butter Roti',
    dietaryType: 'veg',
    description: 'Clay-oven tandoori roti finished generously with melted salted butter.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('butter-roti'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'plain-naan',
    categoryId: 'cat_roti_bread',
    name: 'Plain Naan',
    dietaryType: 'veg',
    description: 'Soft, blistered leavened tandoori flatbread baked to golden perfection.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('plain-naan'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'butter-naan',
    categoryId: 'cat_roti_bread',
    name: 'Butter Naan',
    dietaryType: 'veg',
    description: 'Fluffy clay-oven naan glazed with rich melted butter — ideal for gravies.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('butter-naan'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'garlic-naan',
    categoryId: 'cat_roti_bread',
    name: 'Garlic Naan',
    dietaryType: 'veg',
    description: 'Aromatic tandoori naan topped with minced roasted garlic, fresh coriander & butter.',
    prepTimeMinutes: 9,
    imageUrl: dishImg('garlic-naan'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'kulcha',
    categoryId: 'cat_roti_bread',
    name: 'Kulcha',
    dietaryType: 'veg',
    description: 'Soft, lightly crisp tandoori kulcha sprinkled with sesame & fresh herbs.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('kulcha'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'paratha',
    categoryId: 'cat_roti_bread',
    name: 'Paratha',
    dietaryType: 'veg',
    description: 'Flaky multi-layered whole-wheat lachha paratha roasted golden with ghee.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('paratha'),
    includeInNonVegTemplate: true,
  },

  // E. Non-Veg Special (14)
  {
    id: 'chicken-curry',
    categoryId: 'cat_non_veg',
    name: 'Chicken Curry',
    dietaryType: 'non_veg',
    description: 'Homestyle bone-in chicken slow-simmered in aromatic onion, tomato & roasted garam masala gravy.',
    prepTimeMinutes: 18,
    imageUrl: dishImg('chicken-curry'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-masala',
    categoryId: 'cat_non_veg',
    name: 'Chicken Masala',
    dietaryType: 'non_veg',
    description: 'Succulent chicken pieces coated in thick, richly spiced dhaba-style onion-tomato masala.',
    prepTimeMinutes: 18,
    imageUrl: dishImg('chicken-masala'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-handi',
    categoryId: 'cat_non_veg',
    name: 'Chicken Handi',
    dietaryType: 'non_veg',
    description: 'Slow-braised spiced chicken curry cooked in traditional earthen handi with roasted whole spices.',
    prepTimeMinutes: 22,
    imageUrl: dishImg('chicken-handi'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-kolhapuri',
    categoryId: 'cat_non_veg',
    name: 'Chicken Kolhapuri',
    dietaryType: 'non_veg',
    description: 'Fiery Kolhapuri-style chicken curry crafted with dry coconut, sesame & red kanda-lasun masala.',
    prepTimeMinutes: 20,
    imageUrl: dishImg('chicken-kolhapuri'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-tandoori',
    categoryId: 'cat_non_veg',
    name: 'Chicken Tandoori',
    dietaryType: 'non_veg',
    description: 'Classic yoghurt & Kashmiri chilli marinated chicken roasted smoky in charcoal tandoor with mint chutney.',
    prepTimeMinutes: 22,
    imageUrl: dishImg('chicken-tandoori'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-tikka',
    categoryId: 'cat_non_veg',
    name: 'Chicken Tikka',
    dietaryType: 'non_veg',
    description: 'Juicy boneless chicken morsels skewered & char-grilled over glowing charcoal embers.',
    prepTimeMinutes: 18,
    imageUrl: dishImg('chicken-tikka'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-biryani',
    categoryId: 'cat_non_veg',
    name: 'Chicken Biryani',
    dietaryType: 'non_veg',
    description: 'Aromatic dum-cooked basmati rice layered with marinated chicken, saffron, mint & birista onions.',
    prepTimeMinutes: 20,
    imageUrl: dishImg('chicken-biryani'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'mutton-curry',
    categoryId: 'cat_non_veg',
    name: 'Mutton Curry',
    dietaryType: 'non_veg',
    description: 'Tender slow-cooked goat mutton simmered in traditional Maharashtrian spiced tambda rassa.',
    prepTimeMinutes: 25,
    imageUrl: dishImg('mutton-curry'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'mutton-handi',
    categoryId: 'cat_non_veg',
    name: 'Mutton Handi',
    dietaryType: 'non_veg',
    description: 'Rich slow-braised mutton cooked in clay handi with browned onions, ginger & crushed black pepper.',
    prepTimeMinutes: 25,
    imageUrl: dishImg('mutton-handi'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'mutton-masala',
    categoryId: 'cat_non_veg',
    name: 'Mutton Masala',
    dietaryType: 'non_veg',
    description: 'Melt-in-mouth mutton chunks tossed in thick aromatic roasted coconut & spice masala.',
    prepTimeMinutes: 25,
    imageUrl: dishImg('mutton-masala'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'egg-curry',
    categoryId: 'cat_non_veg',
    name: 'Egg Curry',
    dietaryType: 'egg',
    description: 'Golden-seared boiled eggs simmered in homestyle spiced onion, tomato & coconut gravy.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('egg-curry'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'egg-bhurji',
    categoryId: 'cat_non_veg',
    name: 'Egg Bhurji',
    dietaryType: 'egg',
    description: 'Street-style spicy scrambled eggs cooked on hot tawa with onions, tomatoes & green chillies.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('egg-bhurji'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'fish-curry',
    categoryId: 'cat_non_veg',
    name: 'Fish Curry',
    dietaryType: 'non_veg',
    description: 'Coastal Malvani-style fresh fish fillets simmered in tangy kokum, coconut & red chilli curry.',
    prepTimeMinutes: 18,
    imageUrl: dishImg('fish-curry'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'fish-fry',
    categoryId: 'cat_non_veg',
    name: 'Fish Fry',
    dietaryType: 'non_veg',
    description: 'Crispy rava-coated pan-seared fish steaks marinated in turmeric, tamarind & coastal masala.',
    prepTimeMinutes: 16,
    imageUrl: dishImg('fish-fry'),
    includeInNonVegTemplate: true,
  },

  // F. Breakfast & Snacks (12)
  {
    id: 'poha',
    categoryId: 'cat_breakfast_snacks',
    name: 'Poha',
    dietaryType: 'veg',
    description: 'Fluffy Kanda Poha tempered with mustard seeds, curry leaves, roasted peanuts, sev & fresh lemon.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('poha'),
  },
  {
    id: 'upma',
    categoryId: 'cat_breakfast_snacks',
    name: 'Upma',
    dietaryType: 'veg',
    description: 'Warm roasted semolina savoury breakfast cooked with ghee, vegetables & cashews.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('upma'),
  },
  {
    id: 'idli',
    categoryId: 'cat_breakfast_snacks',
    name: 'Idli',
    dietaryType: 'veg',
    description: 'Soft steamed rice-lentil cakes served piping hot with fresh coconut chutney & aromatic sambar.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('idli'),
  },
  {
    id: 'medu-vada',
    categoryId: 'cat_breakfast_snacks',
    name: 'Medu Vada',
    dietaryType: 'veg',
    description: 'Crispy golden urad dal lentil doughnuts seasoned with pepper & curry leaves, served with sambar.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('medu-vada'),
  },
  {
    id: 'dosa',
    categoryId: 'cat_breakfast_snacks',
    name: 'Dosa',
    dietaryType: 'veg',
    description: 'Crisp golden fermented rice crepe served hot with coconut chutney & tangy sambar.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('dosa'),
  },
  {
    id: 'masala-dosa',
    categoryId: 'cat_breakfast_snacks',
    name: 'Masala Dosa',
    dietaryType: 'veg',
    description: 'Crisp roasted dosa stuffed with spiced potato-onion bhaji, served with sambar & chutneys.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('masala-dosa'),
  },
  {
    id: 'uttappa',
    categoryId: 'cat_breakfast_snacks',
    name: 'Uttappa',
    dietaryType: 'veg',
    description: 'Thick savoury South Indian pancake topped with finely chopped onions, tomatoes & coriander.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('uttappa'),
  },
  {
    id: 'vada-pav',
    categoryId: 'cat_breakfast_snacks',
    name: 'Vada Pav',
    dietaryType: 'veg',
    description: 'Mumbai-Pune favourite spiced batata vada tucked inside soft pav with dry garlic chutney & green chilli.',
    prepTimeMinutes: 7,
    imageUrl: dishImg('vada-pav'),
  },
  {
    id: 'samosa',
    categoryId: 'cat_breakfast_snacks',
    name: 'Samosa',
    dietaryType: 'veg',
    description: 'Flaky golden pastry triangles stuffed with spiced potatoes & peas, served with tamarind & mint chutney.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('samosa'),
  },
  {
    id: 'kachori',
    categoryId: 'cat_breakfast_snacks',
    name: 'Kachori',
    dietaryType: 'veg',
    description: 'Crisp puffed crust filled with aromatic spiced moong dal masala, served with sweet & tangy chutneys.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('kachori'),
  },
  {
    id: 'sandwich',
    categoryId: 'cat_breakfast_snacks',
    name: 'Sandwich',
    dietaryType: 'veg',
    description: 'Toasted Bombay-style vegetable grill sandwich layered with mint chutney, cucumber, tomato & cheese.',
    prepTimeMinutes: 10,
    imageUrl: dishImg('sandwich'),
  },
  {
    id: 'maggi',
    categoryId: 'cat_breakfast_snacks',
    name: 'Maggi',
    dietaryType: 'veg',
    description: 'Hot café-style masala noodles cooked with sautéed veggies, butter & signature spice blend.',
    prepTimeMinutes: 8,
    imageUrl: dishImg('maggi'),
  },

  // G. Chinese (8)
  {
    id: 'veg-fried-rice',
    categoryId: 'cat_chinese',
    name: 'Veg Fried Rice',
    dietaryType: 'veg',
    description: 'High-flame wok-tossed rice with crunchy cabbage, carrots, bell peppers, soy & spring onions.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('veg-fried-rice'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'schezwan-fried-rice',
    categoryId: 'cat_chinese',
    name: 'Schezwan Fried Rice',
    dietaryType: 'veg',
    description: 'Spicy Indo-Chinese fried rice tossed in house-made red chilli-garlic Schezwan sauce.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('schezwan-fried-rice'),
  },
  {
    id: 'veg-hakka-noodles',
    categoryId: 'cat_chinese',
    name: 'Veg Hakka Noodles',
    dietaryType: 'veg',
    description: 'Smoky wok-tossed noodles with julienned vegetables, garlic, soy sauce & spring onion greens.',
    prepTimeMinutes: 12,
    imageUrl: dishImg('veg-hakka-noodles'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'manchurian',
    categoryId: 'cat_chinese',
    name: 'Manchurian',
    dietaryType: 'veg',
    description: 'Crispy fried vegetable dumplings glazed in tangy ginger-garlic soy Manchurian sauce.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('manchurian'),
  },
  {
    id: 'paneer-chilli',
    categoryId: 'cat_chinese',
    name: 'Paneer Chilli',
    dietaryType: 'veg',
    description: 'Crisp battered paneer tossed with diced capsicum, onions, green chillies & savoury chilli glaze.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('paneer-chilli'),
  },
  {
    id: 'chicken-fried-rice',
    categoryId: 'cat_chinese',
    name: 'Chicken Fried Rice',
    dietaryType: 'non_veg',
    description: 'Wok-tossed basmati rice with tender diced chicken, egg, spring onions & aromatic soy seasoning.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('chicken-fried-rice'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-noodles',
    categoryId: 'cat_chinese',
    name: 'Chicken Noodles',
    dietaryType: 'non_veg',
    description: 'Smoky street-style Hakka noodles stir-fried with shredded chicken, crunchy veggies & chilli oil.',
    prepTimeMinutes: 14,
    imageUrl: dishImg('chicken-noodles'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'chicken-manchurian',
    categoryId: 'cat_chinese',
    name: 'Chicken Manchurian',
    dietaryType: 'non_veg',
    description: 'Golden fried chicken bites tossed in bold Indo-Chinese garlic-soy Manchurian glaze.',
    prepTimeMinutes: 15,
    imageUrl: dishImg('chicken-manchurian'),
    includeInNonVegTemplate: true,
  },

  // H. Beverages & Desserts (10)
  {
    id: 'tea',
    categoryId: 'cat_beverages_desserts',
    name: 'Tea',
    dietaryType: 'veg',
    description: 'Freshly brewed Indian cutting masala chai infused with crushed ginger & green cardamom.',
    prepTimeMinutes: 5,
    imageUrl: dishImg('tea'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'coffee',
    categoryId: 'cat_beverages_desserts',
    name: 'Coffee',
    dietaryType: 'veg',
    description: 'Rich frothy hot Indian filter / café coffee brewed fresh to order.',
    prepTimeMinutes: 5,
    imageUrl: dishImg('coffee'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'cold-coffee',
    categoryId: 'cat_beverages_desserts',
    name: 'Cold Coffee',
    dietaryType: 'veg',
    description: 'Chilled thick blended iced coffee finished with creamy cocoa dust.',
    prepTimeMinutes: 6,
    imageUrl: dishImg('cold-coffee'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'buttermilk',
    categoryId: 'cat_beverages_desserts',
    name: 'Buttermilk',
    dietaryType: 'veg',
    description: 'Cooling spiced masala chaas whisked with roasted cumin, mint, ginger & rock salt.',
    prepTimeMinutes: 4,
    imageUrl: dishImg('buttermilk'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'lassi',
    categoryId: 'cat_beverages_desserts',
    name: 'Lassi',
    dietaryType: 'veg',
    description: 'Thick chilled Punjabi sweet curd lassi topped with fresh malai & cardamom.',
    prepTimeMinutes: 5,
    imageUrl: dishImg('lassi'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'fresh-lime',
    categoryId: 'cat_beverages_desserts',
    name: 'Fresh Lime',
    dietaryType: 'veg',
    description: 'Refreshing sweet-salted fresh nimbu pani / lime soda served chilled over ice.',
    prepTimeMinutes: 4,
    imageUrl: dishImg('fresh-lime'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'gulab-jamun',
    categoryId: 'cat_beverages_desserts',
    name: 'Gulab Jamun',
    dietaryType: 'veg',
    description: 'Warm melt-in-mouth khoya dumplings soaked in fragrant rose-cardamom sugar syrup.',
    prepTimeMinutes: 5,
    imageUrl: dishImg('gulab-jamun'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'ice-cream',
    categoryId: 'cat_beverages_desserts',
    name: 'Ice Cream',
    dietaryType: 'veg',
    description: 'Creamy double-scoop dessert served chilled (Vanilla, Butterscotch, or Kesar Pista).',
    prepTimeMinutes: 4,
    imageUrl: dishImg('ice-cream'),
    includeInNonVegTemplate: true,
  },
  {
    id: 'shrikhand',
    categoryId: 'cat_beverages_desserts',
    name: 'Shrikhand',
    dietaryType: 'veg',
    description: 'Traditional Maharashtrian velvety kesar-elaichi strained yoghurt sweet garnished with pistachios.',
    prepTimeMinutes: 4,
    imageUrl: dishImg('shrikhand'),
  },
  {
    id: 'basundi',
    categoryId: 'cat_beverages_desserts',
    name: 'Basundi',
    dietaryType: 'veg',
    description: 'Slow-reduced saffron & nutmeg thickened milk delicacy studded with slivered almonds & charoli.',
    prepTimeMinutes: 5,
    imageUrl: dishImg('basundi'),
  },
];

export function getMasterDishById(dishId: string): MasterMenuDish | undefined {
  return MASTER_MENU_DISHES.find((d) => d.id === dishId);
}

/**
 * Returns the category & dish template matching the hotel's chosen Food Type.
 * - pure_veg: Vegetarian dishes only (zero non-veg / egg items).
 * - non_veg: Non-Veg mains & Chinese + commonly available vegetarian side dishes (Roti, Rice, Dal, Beverages).
 * - both: Complete 8-category library keeping Veg and Non-Veg cleanly separated.
 */
export function buildDraftMenuTemplateForFoodType(foodType: RestaurantFoodType): {
  categories: MasterMenuCategory[];
  dishes: MasterMenuDish[];
} {
  let dishes: MasterMenuDish[];
  if (foodType === 'pure_veg') {
    dishes = MASTER_MENU_DISHES.filter((d) => d.dietaryType === 'veg');
  } else if (foodType === 'non_veg') {
    dishes = MASTER_MENU_DISHES.filter(
      (d) => d.dietaryType !== 'veg' || Boolean(d.includeInNonVegTemplate)
    );
  } else {
    dishes = [...MASTER_MENU_DISHES];
  }

  const usedCategoryIds = new Set(dishes.map((d) => d.categoryId));
  const categories = MASTER_MENU_CATEGORIES.filter((c) => usedCategoryIds.has(c.id));

  return { categories, dishes };
}
