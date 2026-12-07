import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Recipe, Screen, GroceryListItem, Ingredient } from './types';
import { firestoreSync } from './services/firestoreSync';
import WelcomeScreen from './components/WelcomeScreen';
import AddRecipeScreen from './components/AddRecipeScreen';
import RecipeListScreen from './components/RecipeListScreen';
import RecipeDetailScreen from './components/RecipeDetailScreen';
import GroceryListScreen from './components/GroceryListScreen';
import BottomNav from './components/BottomNav';
import SearchModal from './components/SearchModal';
import { DEFAULT_CATEGORIES } from './constants';
import TimerScreen from './components/TimerScreen';
import { normalizeRecipeImage } from './services/imageUtils';
import { numberToFraction } from './services/fractionUtils';

const App: React.FC = () => {
    const [currentScreen, setCurrentScreen] = useState<Screen>('welcome');
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [recipes, setRecipes] = useState<Recipe[]>([]);
    const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
    const [recipeToDelete, setRecipeToDelete] = useState<string | null>(null);
    const [groceryList, setGroceryList] = useState<GroceryListItem[]>([]);
    const [isOnline, setIsOnline] = useState(true);
    const [syncInProgressUI, setSyncInProgressUI] = useState(false);

    // Timer state
    const [timerEndTime, setTimerEndTime] = useState<number | null>(null);
    const [timerIsPaused, setTimerIsPaused] = useState(false);
    const [remainingOnPause, setRemainingOnPause] = useState<number | null>(null);
    const [timeLeft, setTimeLeft] = useState(0);
    const [isAlarmModalOpen, setIsAlarmModalOpen] = useState(false);

    const timerIntervalRef = useRef<number | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const alarmGainNodeRef = useRef<GainNode | null>(null);
    const alarmIntervalRef = useRef<number | null>(null);
    
    const allCategories = useMemo(() => {
        const categoriesFromRecipes = recipes.flatMap(r => r.categories || []);
        return [...new Set([...DEFAULT_CATEGORIES, ...categoriesFromRecipes])];
    }, [recipes]);
    
    const sortedRecipes = useMemo(() => {
        return [...recipes].sort((a, b) => {
            const dateA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
            const dateB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
            return dateB - dateA;
        });
    }, [recipes]);

    const sortedGroceryList = useMemo(() => {
        return [...groceryList].sort((a, b) => {
            const posA = typeof a.position === 'number' ? a.position : 0;
            const posB = typeof b.position === 'number' ? b.position : 0;
            if (posA !== posB) return posA - posB;
            const dateA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
            const dateB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
            return dateB - dateA;
        });
    }, [groceryList]);

    const activeScreen = isSearchOpen ? 'search' : currentScreen;

    const recipesRef = useRef<Recipe[]>(recipes);
    useEffect(() => {
        recipesRef.current = recipes;
    }, [recipes]);

    const groceryListRef = useRef<GroceryListItem[]>(groceryList);
    useEffect(() => {
        groceryListRef.current = groceryList;
    }, [groceryList]);

    // Track touch start for in-app swipe right gesture
    const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

    // Browser History & Swipe-to-Back management (fixes closing app on swipe right)
    useEffect(() => {
        // Ensure initial root history state
        const baseState = { screen: 'welcome', isSearchOpen: false };
        window.history.replaceState(baseState, '');

        const handlePopState = (event: PopStateEvent) => {
            const state = event.state;
            if (state) {
                setIsSearchOpen(Boolean(state.isSearchOpen));
                if (state.screen) {
                    setCurrentScreen(state.screen);
                    if (state.screen === 'recipe-detail' && state.recipeId) {
                        const target = recipesRef.current.find(r => r.id === state.recipeId);
                        if (target) setSelectedRecipe(target);
                    } else if (state.screen !== 'recipe-detail') {
                        setSelectedRecipe(null);
                    }
                }
            } else {
                // If popped without state, fallback safely to recipes or welcome home page
                setIsSearchOpen(false);
                setCurrentScreen(prev => (prev === 'recipe-detail' ? 'recipes' : 'welcome'));
                setSelectedRecipe(null);
            }
        };

        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, []);

    // Connect to Firestore real-time listeners & handle automatic wake-up / focus re-sync
    useEffect(() => {
        setSyncInProgressUI(true);

        const handleOnline = () => setIsOnline(true);
        const handleOffline = () => setIsOnline(false);
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        // Auto re-sync when tab or PWA wakes up from background / unlocks screen
        const handleVisibilityOrFocus = async () => {
            if (document.visibilityState === 'visible') {
                try {
                    const [serverGrocery, serverRecipes] = await Promise.all([
                        firestoreSync.fetchGroceryFromServer(),
                        firestoreSync.fetchRecipesFromServer()
                    ]);
                    if (serverGrocery.length > 0) setGroceryList(serverGrocery);
                    if (serverRecipes.length > 0) setRecipes(serverRecipes);
                    setIsOnline(true);
                } catch (e) {
                    console.warn("Visibility re-sync notice:", e);
                }
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityOrFocus);
        window.addEventListener('focus', handleVisibilityOrFocus);

        const unsubRecipes = firestoreSync.subscribeRecipes(
            (fetchedRecipes) => {
                setRecipes(fetchedRecipes);
                setSyncInProgressUI(false);
                setIsOnline(true);
            },
            (err) => {
                console.error("Firestore recipes error:", err);
                setSyncInProgressUI(false);
                setIsOnline(false);
            }
        );

        const unsubGrocery = firestoreSync.subscribeGrocery(
            (fetchedGrocery) => {
                setGroceryList(fetchedGrocery);
                setIsOnline(true);
            },
            (err) => {
                console.error("Firestore grocery error:", err);
            }
        );

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
            window.removeEventListener('focus', handleVisibilityOrFocus);
            unsubRecipes();
            unsubGrocery();
        };
    }, []);

    const playAlarm = () => {
        if (!audioContextRef.current) {
            audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
            alarmGainNodeRef.current = audioContextRef.current.createGain();
            alarmGainNodeRef.current.connect(audioContextRef.current.destination);
        }
        const audioContext = audioContextRef.current;
        const alarmGainNode = alarmGainNodeRef.current;
        if (!audioContext || !alarmGainNode) return;
        alarmGainNode.gain.setValueAtTime(0.5, audioContext.currentTime);
        const sequence = () => {
            if (audioContext.state === 'suspended') audioContext.resume();
            const now = audioContext.currentTime;
            const playNote = (freq: number, start: number, duration: number) => {
                const osc = audioContext.createOscillator();
                const gain = audioContext.createGain();
                osc.connect(gain); gain.connect(alarmGainNode);
                osc.type = 'sine'; osc.frequency.value = freq;
                gain.gain.setValueAtTime(0, start);
                gain.gain.linearRampToValueAtTime(1, start + 0.01);
                gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
                osc.start(start); osc.stop(start + duration);
            };
            playNote(523.25, now, 0.15); playNote(783.99, now + 0.2, 0.3);
        };
        sequence();
        alarmIntervalRef.current = window.setInterval(sequence, 1500);
    };

    const resetTimer = () => {
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        if (alarmIntervalRef.current) { clearInterval(alarmIntervalRef.current); alarmIntervalRef.current = null; }
        if (audioContextRef.current && alarmGainNodeRef.current) {
            const now = audioContextRef.current.currentTime;
            alarmGainNodeRef.current.gain.cancelScheduledValues(now);
            alarmGainNodeRef.current.gain.linearRampToValueAtTime(0, now + 0.1);
        }
        setTimerEndTime(null); setTimerIsPaused(false); setRemainingOnPause(null); setTimeLeft(0);
    };

    const stopAlarm = () => { setIsAlarmModalOpen(false); resetTimer(); };
    
    useEffect(() => {
        const updateTimer = () => {
            if (timerEndTime && !timerIsPaused) {
                const remaining = Math.round((timerEndTime - Date.now()) / 1000);
                if (remaining > 0) { setTimeLeft(remaining); } 
                else { setTimeLeft(0); if (timerIntervalRef.current) clearInterval(timerIntervalRef.current); playAlarm(); setIsAlarmModalOpen(true); }
            }
        };
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        if (timerEndTime && !timerIsPaused) { updateTimer(); timerIntervalRef.current = window.setInterval(updateTimer, 1000); }
        return () => { if (timerIntervalRef.current) clearInterval(timerIntervalRef.current); };
    }, [timerEndTime, timerIsPaused]);

    const startTimer = (duration: number) => { if (duration <= 0) return; resetTimer(); setTimerEndTime(Date.now() + duration * 1000); setTimeLeft(duration); };
    const pauseResumeTimer = () => {
        if (timerIsPaused) { if (remainingOnPause) setTimerEndTime(Date.now() + remainingOnPause); setTimerIsPaused(false); setRemainingOnPause(null); } 
        else { if (timerEndTime) setRemainingOnPause(timerEndTime - Date.now()); setTimerIsPaused(true); }
    };

    const setActiveScreen = (screen: Screen, pushHistory = true) => { 
        if (screen === 'search') {
            setIsSearchOpen(true);
            if (pushHistory) {
                window.history.pushState({ screen: currentScreen, recipeId: selectedRecipe?.id, isSearchOpen: true }, '');
            }
        } else { 
            setIsSearchOpen(false); 
            setCurrentScreen(screen); 
            if (screen !== 'recipe-detail') {
                setSelectedRecipe(null);
            }
            if (pushHistory) {
                window.history.pushState({ screen, isSearchOpen: false }, '');
            }
        } 
    };

    const viewRecipe = (recipe: Recipe, pushHistory = true) => { 
        setSelectedRecipe(recipe); 
        setCurrentScreen('recipe-detail'); 
        setIsSearchOpen(false); 
        if (pushHistory) {
            window.history.pushState({ screen: 'recipe-detail', recipeId: recipe.id, isSearchOpen: false }, '');
        }
    };

    const handleBackNavigation = () => {
        if (isSearchOpen) {
            if (window.history.state?.isSearchOpen) {
                window.history.back();
            } else {
                setIsSearchOpen(false);
            }
            return;
        }

        if (window.history.state && window.history.state.screen && window.history.state.screen !== 'welcome') {
            window.history.back();
        } else {
            // Fallback if no history entry exists
            if (currentScreen === 'recipe-detail') {
                setActiveScreen('recipes', true);
            } else {
                setActiveScreen('welcome', true);
            }
            setSelectedRecipe(null);
        }
    };

    const handleTouchStart = (e: React.TouchEvent) => {
        if (e.touches.length === 1) {
            touchStartRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
                time: Date.now()
            };
        }
    };

    const handleTouchEnd = (e: React.TouchEvent) => {
        if (!touchStartRef.current) return;
        const touch = e.changedTouches[0];
        const deltaX = touch.clientX - touchStartRef.current.x;
        const deltaY = touch.clientY - touchStartRef.current.y;
        const elapsed = Date.now() - touchStartRef.current.time;
        const startX = touchStartRef.current.x;
        touchStartRef.current = null;

        // Only trigger when not on root welcome screen or when search is open
        const canGoBack = isSearchOpen || currentScreen !== 'welcome';
        if (!canGoBack) return;

        // Swipe right: starts in the left portion (< 35% of screen width or < 140px), moved right > 70px, mostly horizontal
        const isSwipeRight = 
            startX < Math.max(140, window.innerWidth * 0.35) &&
            deltaX > 70 &&
            deltaX > Math.abs(deltaY) * 1.8 &&
            elapsed < 500;

        if (isSwipeRight) {
            handleBackNavigation();
        }
    };
    
    const addRecipe = async (recipe: Recipe) => {
        const normalizedRecipe = await normalizeRecipeImage(recipe);
        // Optimistic UI update so the user immediately sees the recipe
        setRecipes(prev => [normalizedRecipe, ...prev.filter(r => r.id !== normalizedRecipe.id)]);
        setActiveScreen('recipes');
        try {
            await firestoreSync.saveRecipe(normalizedRecipe);
        } catch (e: any) {
            console.error("Error saving recipe to Firestore:", e);
            alert(`Erreur lors de l'enregistrement de la recette dans Firestore: ${e?.message || e}`);
        }
    };

    const updateRecipe = async (updatedRecipe: Recipe) => {
        let finalRecipe = await normalizeRecipeImage(updatedRecipe);
        finalRecipe = { ...finalRecipe, updatedAt: new Date().toISOString() };
        setSelectedRecipe(finalRecipe);
        setRecipes(prev => prev.map(r => r.id === finalRecipe.id ? finalRecipe : r));
        try {
            await firestoreSync.saveRecipe(finalRecipe);
        } catch (e: any) {
            console.error("Error updating recipe in Firestore:", e);
        }
    };

    const deleteRecipe = async (id: string) => {
        const recipe = recipes.find(r => r.id === id);
        if (selectedRecipe?.id === id) { handleBackNavigation(); }
        setRecipeToDelete(null);
        // Optimistic UI update so the recipe immediately disappears
        setRecipes(prev => prev.filter(r => r.id !== id));
        try {
            await firestoreSync.deleteRecipe(id, recipe?.imageUrl);
        } catch (e) {
            console.error("Error deleting recipe:", e);
        }
    };
    
    const generateGroceryId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID()
        : (Date.now().toString(36) + Math.random().toString(36).substring(2, 9));

    const toggleGroceryItemFromIngredient = async (ingredient: Ingredient) => {
        const str = `${ingredient.quantity ? `${numberToFraction(ingredient.quantity)} ` : ''}${ingredient.unit || ''} ${ingredient.name}`.trim();
        const existing = groceryListRef.current.find(item => item.name.toLowerCase() === str.toLowerCase() || (ingredient.name && item.name.toLowerCase().includes(ingredient.name.toLowerCase())));
        if (existing) {
            await deleteGroceryItem(existing.id);
        } else {
            await addCustomGroceryItem(str);
        }
    };

    const toggleAllGroceryItems = async (ingredients: Ingredient[], shouldAdd: boolean) => {
        const currentList = groceryListRef.current;
        if (!shouldAdd) {
            const itemsToDelete = currentList.filter(item => 
                ingredients.some(ing => item.name.toLowerCase().includes(ing.name.toLowerCase()))
            );
            const deleteIds = new Set(itemsToDelete.map(i => i.id));
            groceryListRef.current = currentList.filter(i => !deleteIds.has(i.id));
            setGroceryList(prev => prev.filter(i => !deleteIds.has(i.id)));
            try {
                await firestoreSync.deleteGroceryItemsBatch(itemsToDelete.map(i => i.id));
            } catch (e) {
                console.error("Error deleting grocery items in batch:", e);
            }
        } else {
            const currentMinPos = currentList.length > 0 
                ? Math.min(...currentList.map(i => typeof i.position === 'number' ? i.position : 0)) 
                : 0;
            const newItems: GroceryListItem[] = [];
            
            ingredients.forEach((ing, index) => {
                const str = `${ing.quantity ? `${numberToFraction(ing.quantity)} ` : ''}${ing.unit || ''} ${ing.name}`.trim();
                const alreadyExists = currentList.some(item => item.name.toLowerCase().includes(ing.name.toLowerCase()));
                if (!alreadyExists) {
                    newItems.push({
                        id: generateGroceryId(),
                        name: str,
                        completed: false,
                        updatedAt: new Date().toISOString(),
                        position: currentMinPos - (index + 1) * 1000
                    });
                }
            });

            if (newItems.length > 0) {
                groceryListRef.current = [...newItems, ...currentList];
                setGroceryList(prev => [...newItems, ...prev]);
                try {
                    await firestoreSync.saveGroceryItemsBatch(newItems);
                } catch (e) {
                    console.error("Error adding grocery items in batch:", e);
                }
            }
        }
    };
        
    const addCustomGroceryItem = async (name: string) => {
        const currentList = groceryListRef.current;
        const minPos = currentList.length > 0 
            ? Math.min(...currentList.map(i => typeof i.position === 'number' ? i.position : 0)) 
            : 0;
        const newItem: GroceryListItem = { 
            id: generateGroceryId(), 
            name, 
            completed: false, 
            updatedAt: new Date().toISOString(),
            position: minPos - 1000 
        };

        groceryListRef.current = [newItem, ...currentList.filter(i => i.id !== newItem.id)];
        setGroceryList(prev => [newItem, ...prev.filter(i => i.id !== newItem.id)]);

        try {
            await firestoreSync.saveGroceryItem(newItem);
        } catch (e) {
            console.error("Error adding grocery item:", e);
        }
    };

    const toggleGroceryItem = async (id: string) => {
        const item = groceryList.find(i => i.id === id);
        if (item) {
            const updatedItem: GroceryListItem = {
                ...item,
                completed: !item.completed,
                updatedAt: new Date().toISOString()
            };
            // Optimistic UI update
            setGroceryList(prev => prev.map(i => i.id === id ? updatedItem : i));
            try {
                await firestoreSync.saveGroceryItem(updatedItem);
            } catch (e) {
                console.error("Error toggling grocery item:", e);
            }
        }
    };

    const updateGroceryItem = async (id: string, name: string) => {
        const item = groceryList.find(i => i.id === id);
        if (item) {
            const updatedItem: GroceryListItem = {
                ...item,
                name,
                updatedAt: new Date().toISOString()
            };
            // Optimistic UI update
            setGroceryList(prev => prev.map(i => i.id === id ? updatedItem : i));
            try {
                await firestoreSync.saveGroceryItem(updatedItem);
            } catch (e) {
                console.error("Error updating grocery item:", e);
            }
        }
    };

    const deleteGroceryItem = async (id: string) => {
        // Optimistic UI update
        groceryListRef.current = groceryListRef.current.filter(i => i.id !== id);
        setGroceryList(prev => prev.filter(i => i.id !== id));
        try {
            await firestoreSync.deleteGroceryItem(id);
        } catch (e) {
            console.error("Error deleting grocery item:", e);
        }
    };

    const moveGroceryItem = async (oldIndex: number, newIndex: number) => {
        if (oldIndex === newIndex) return;
        const list = [...sortedGroceryList];
        const item = { ...list[oldIndex] };
        list.splice(oldIndex, 1);
        list.splice(newIndex, 0, item);

        const prevItem = list[newIndex - 1];
        const nextItem = list[newIndex + 1];
        
        let newPos = 0;
        if (prevItem && nextItem) {
            newPos = ((prevItem.position || 0) + (nextItem.position || 0)) / 2;
        } else if (prevItem) {
            newPos = (prevItem.position || 0) + 1000;
        } else if (nextItem) {
            newPos = (nextItem.position || 0) - 1000;
        }

        item.position = newPos;
        item.updatedAt = new Date().toISOString();
        
        // Optimistic UI update
        setGroceryList(list.map(i => i.id === item.id ? item : i));
        try {
            await firestoreSync.saveGroceryItem(item);
        } catch (e) {
            console.error("Error moving grocery item:", e);
        }
    };

    const renderScreen = () => {
        switch (currentScreen) {
            case 'welcome': return <WelcomeScreen setActiveScreen={setActiveScreen} recipes={sortedRecipes} groceryList={sortedGroceryList} />;
            case 'recipes': return <RecipeListScreen recipes={sortedRecipes} onSelectRecipe={viewRecipe} onDeleteRequest={setRecipeToDelete} />;
            case 'add': return <AddRecipeScreen onAddRecipe={addRecipe} setActiveScreen={setActiveScreen} onBack={handleBackNavigation} allCategories={allCategories} />;
            case 'list': return <GroceryListScreen items={sortedGroceryList} onAddItem={addCustomGroceryItem} onDeleteItem={deleteGroceryItem} onUpdateItem={updateGroceryItem} onToggleItem={toggleGroceryItem} onMoveItem={moveGroceryItem} onBack={handleBackNavigation} />;
            case 'timer': return <TimerScreen onBack={handleBackNavigation} timeLeft={timeLeft} isPaused={timerIsPaused} isActive={timerEndTime !== null} onStart={startTimer} onPauseResume={pauseResumeTimer} onReset={resetTimer} />;
            case 'recipe-detail': return selectedRecipe ? <RecipeDetailScreen recipe={selectedRecipe} onBack={handleBackNavigation} onDeleteRequest={setRecipeToDelete} onUpdateRecipe={updateRecipe} groceryList={sortedGroceryList} onToggleGroceryItem={toggleGroceryItemFromIngredient} onToggleAllGroceryItems={toggleAllGroceryItems} recipes={recipes} /> : <RecipeListScreen recipes={sortedRecipes} onSelectRecipe={viewRecipe} onDeleteRequest={setRecipeToDelete}/>;
            default: return <WelcomeScreen setActiveScreen={setActiveScreen} recipes={sortedRecipes} groceryList={sortedGroceryList} />;
        }
    };

    return (
        <div 
            className="max-w-lg mx-auto font-sans bg-[#F9F9F5] min-h-screen"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
        >
            <div className={`fixed z-50 ${currentScreen === 'recipe-detail' ? 'top-5 left-16' : 'top-5 right-5'}`}>
                {syncInProgressUI ? (
                    <div className="w-6 h-6 flex items-center justify-center bg-white rounded-full shadow-md" title="Synchronisation Firestore...">
                        <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-blue-500"></div>
                    </div>
                ) : isOnline ? (
                    <div className="w-6 h-6 flex items-center justify-center bg-white rounded-full shadow-md" title="Connecté à Firebase Firestore en temps réel">
                        <div className="w-2.5 h-2.5 bg-green-500 rounded-full animate-pulse"></div>
                    </div>
                ) : (
                    <div className="w-6 h-6 flex items-center justify-center bg-white rounded-full shadow-md" title="Mode hors-ligne (Firestore Caching)">
                        <div className="w-2.5 h-2.5 bg-amber-500 rounded-full"></div>
                    </div>
                )}
            </div>
            <main>{renderScreen()}</main>
            <BottomNav activeScreen={activeScreen} setActiveScreen={setActiveScreen} />
            {isAlarmModalOpen && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100]">
                    <div className="bg-white rounded-2xl p-6 m-4 max-w-sm w-full text-center shadow-lg">
                        <h2 className="text-2xl font-bold text-gray-800 mb-6">Temps écoulé !</h2>
                        <button onClick={stopAlarm} className="px-6 py-4 rounded-xl bg-red-500 text-white font-semibold w-full text-lg">ARRÊTER</button>
                    </div>
                </div>
            )}
            {isSearchOpen && <SearchModal recipes={sortedRecipes} onSelectRecipe={viewRecipe} onClose={handleBackNavigation} />}
            {recipeToDelete && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
                    <div className="bg-white rounded-2xl p-6 m-4 max-w-sm w-full text-center shadow-lg">
                        <h2 className="text-xl font-bold text-gray-800 mb-4">Confirmer la suppression</h2>
                        <p className="text-gray-600 mb-6">Êtes-vous sûr de vouloir supprimer cette recette ?</p>
                        <div className="flex justify-center gap-4">
                            <button onClick={() => setRecipeToDelete(null)} className="px-6 py-3 rounded-xl bg-gray-200 text-gray-800 font-semibold w-full">Annuler</button>
                            <button onClick={() => deleteRecipe(recipeToDelete)} className="px-6 py-3 rounded-xl bg-red-500 text-white font-semibold w-full">Supprimer</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default App;
