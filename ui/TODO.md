The entire frontend will be contained in this UI folder. Principle targets are simplicity, while maintaining the React to Python structure.

Ultimately, the point of HoustonObjects is to make the UI simpler. I'd like there to be singular files for:
1. The Navbar - with changable button labels, click destinations, and appearance types
2. Each Main Screen:
    - Jam Page     (Handling Jam / Song / Setlists like now in a single page)
    - Manager Page (one file shared for managing any type HoustonObject - usually presets, songs, or setlists using the same code)
    - Settings Page
    - Mixer Page
    - And so on for each unique screen that cannot be reduced into one of shared functionality
3. Each type of popup