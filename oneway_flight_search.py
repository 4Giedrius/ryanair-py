from datetime import datetime, timedelta
from ryanair import Ryanair
import time

api = Ryanair(currency="EUR")  # Euro currency

def search_oneway_flights(
    origin_airports: list = None,
    destinations: list = None,
    max_price: int = 200,
    start_date: str = "2025-04-01",
    end_date: str = "2025-05-30",
    departure_time_from: str = "00:00",
    departure_time_to: str = "23:59",
    sort_by: str = "price"  # "price", "date", "destination"
):
    """
    Search for one-way flights from origin airports to multiple destinations
    Args:
        origin_airports (list): List of origin airport codes (defaults to KUN, VNO)
        destinations (list): Optional list of destination country codes or airport codes
        max_price (int): Maximum price for flights
        start_date (str): Start date for the search in 'YYYY-MM-DD' format
        end_date (str): End date for the search in 'YYYY-MM-DD' format
        departure_time_from (str): Earliest departure time in 'HH:MM' format
        departure_time_to (str): Latest departure time in 'HH:MM' format
        sort_by (str): Sort criteria - "price", "date", or "destination"
    """
    # Default to Lithuanian airports if none provided
    if origin_airports is None:
        origin_airports = ['KUN', 'VNO']
    
    # Check if destinations are provided
    destination_airports = []
    if destinations:
        for destination in destinations:
            if len(destination) == 2:  # Country code
                destination_airports.extend(api.get_airports_by_country(destination))
            else:  # Airport code
                destination_airports.append(destination)
    
    period_start = datetime.strptime(start_date, '%Y-%m-%d')
    period_end = datetime.strptime(end_date, '%Y-%m-%d')
    
    print(f"🛫 One-Way Flight Search")
    print(f"📅 Search Period: {start_date} to {end_date}")
    print(f"🛬 Origins: {', '.join(origin_airports)}")
    print(f"💰 Max Price: {max_price}€")
    print(f"⏰ Departure Time: {departure_time_from} - {departure_time_to}")
    if destination_airports:
        print(f"🌍 Destinations: {len(destination_airports)} airports")
    else:
        print(f"🌍 Destinations: All available")
    
    # Display visual indicators explanation
    print(f"🎨 Visual Indicators Legend:")
    print(f"   💰 Price: 💰💰💰 (≤50€) | 💰💰 (≤100€) | 💰 (≤150€) | 💸 (≥300€)")
    print(f"   🏖️ Destinations: 🇬🇧 (UK) | 🏖️ (Barcelona) | ☀️ (Malaga/Alicante) | 🏛️ (Rome/Madrid) | 🍀 (Ireland)")
    print(f"   📍 Quality: 🎯 (Great deal <100€) | ✨ (Good deal <150€)")
    print("=" * 80)
    
    all_flights = []
    
    for origin in origin_airports:
        print(f"Searching from {origin}...")
        
        flights = api.get_cheapest_flights(
            airport=origin,
            date_from=period_start,
            date_to=period_end,
            departure_time_from=departure_time_from,
            departure_time_to=departure_time_to,
            max_price=max_price
        )
        
        for flight in flights:
            # Check if destination is in the list of valid destinations
            if destinations and destination_airports:
                if flight.destination not in destination_airports:
                    continue
            
            all_flights.append(flight)
        
        time.sleep(0.5)  # Small delay between API calls
    
    if not all_flights:
        print("❌ No flights found matching your criteria.")
        return
    
    # Sort flights based on criteria
    if sort_by == "price":
        all_flights.sort(key=lambda x: x.price)
    elif sort_by == "date":
        all_flights.sort(key=lambda x: x.departureTime)
    elif sort_by == "destination":
        all_flights.sort(key=lambda x: (x.destination, x.price))
    
    print(f"✅ Found {len(all_flights)} flights (sorted by {sort_by}):")
    print("=" * 80)
    
    for flight in all_flights:
        # Price indicators
        price_indicator = ""
        if flight.price <= 50:
            price_indicator = "💰💰💰"  # Super cheap
        elif flight.price <= 100:
            price_indicator = "💰💰"    # Cheap
        elif flight.price <= 150:
            price_indicator = "💰"      # Good price
        elif flight.price >= 300:
            price_indicator = "💸"      # Expensive
        
        # Airport/Destination indicators
        dest_indicator = ""
        popular_destinations = {
            'BCN': '🏖️', 'MAD': '🏛️', 'LTN': '🇬🇧', 'STN': '🇬🇧', 'DUB': '🍀',
            'FCO': '🏛️', 'CIA': '🏛️', 'NAP': '🍕', 'ATH': '🏛️', 'PMI': '🏝️',
            'IBZ': '🎉', 'AGP': '☀️', 'ALC': '☀️', 'LPA': '🌴', 'TFS': '🌋',
            'MXP': '🏛️', 'BGY': '🏛️', 'VCE': '⛵', 'BLQ': '🍝', 'PSA': '🗼',
            'SKG': '🏛️', 'RHO': '🏝️', 'HER': '🏺', 'CFU': '🌊', 'LIS': '🇵🇹',
            'OPO': '🍷', 'FAO': '🏖️', 'VIE': '🎼', 'PRG': '🏰', 'WAW': '🏛️',
            'BUD': '🛁', 'RIX': '🏰', 'TLL': '🏛️', 'HEL': '🇫🇮', 'ARN': '🇸🇪',
            'CPH': '🇩🇰', 'OSL': '🇳🇴', 'KEF': '❄️'
        }
        if flight.destination in popular_destinations:
            dest_indicator = popular_destinations[flight.destination]
        
        # Quality indicators
        quality_indicator = ""
        if flight.price < 100:
            quality_indicator = "🎯"  # Great deal
        elif flight.price < 150:
            quality_indicator = "✨"  # Good deal
        
        # Combine all indicators
        all_indicators = f"{price_indicator}{dest_indicator} {quality_indicator}".strip()
        
        # Format flight information
        departure_date = flight.departureTime.strftime('%Y-%m-%d')
        departure_time = flight.departureTime.strftime('%H:%M')
        departure_day = flight.departureTime.strftime('%a')
        
        print(f"{flight.origin} => {flight.destination} {round(flight.price)}€ "
              f"{departure_date} {departure_time} [{departure_day}] {all_indicators}")
        print(f"   {flight.flightNumber} | {flight.destinationFull}")
        print()

# Warm country airports - same as in weekend search
WARM_AIRPORTS = [
    # Spain
    'BCN',  # Barcelona
    'MAD',  # Madrid
    'AGP',  # Malaga
    'ALC',  # Alicante
    'PMI',  # Palma, Mallorca
    'LPA',  # Las Palmas, Gran Canaria
    'TFS',  # Tenerife South
    'IBZ',  # Ibiza
    'VLC',  # Valencia
    'SVQ',  # Seville
    'BIO',  # Bilbao
    'SDR',  # Santander
    
    # Italy
    'FCO',  # Rome Fiumicino
    'CIA',  # Rome Ciampino
    'MXP',  # Milan Malpensa
    'BGY',  # Milan Bergamo
    'LIN',  # Milan Linate
    'NAP',  # Naples
    'CTA',  # Catania, Sicily
    'PMO',  # Palermo, Sicily
    'BRI',  # Bari
    'VCE',  # Venice
    'FLR',  # Florence
    'PSA',  # Pisa
    'BOL',  # Bologna
    'RMI',  # Rimini
    'PSR',  # Pescara
    'REG',  # Reggio Calabria
    'TSF',  # Treviso
    'TRN',  # Turin
    
    # Greece
    'ATH',  # Athens
    'SKG',  # Thessaloniki
    'RHO',  # Rhodes
    'HER',  # Heraklion, Crete
    'CHQ',  # Chania, Crete
    'CFU',  # Corfu
    'ZTH',  # Zakynthos
    'KGS',  # Kos
    'JTR',  # Santorini
    'MYK',  # Mykonos
    'KVA',  # Kavala
    
    # Portugal
    'LIS',  # Lisbon
    'OPO',  # Porto
    'FAO',  # Faro
    'FNC',  # Funchal, Madeira
    'TER',  # Terceira, Azores
    'PDL',  # Ponta Delgada, Azores
    
    # Cyprus
    'LCA',  # Larnaca
    'PFO',  # Paphos
    
    # Malta
    'MLA',  # Malta
    
    # Croatia
    'ZAG',  # Zagreb
    'SPU',  # Split
    'DBV',  # Dubrovnik
    'ZAD',  # Zadar
    'PUY',  # Pula
    'RJK',  # Rijeka
    'BWK',  # Bol, Brac Island
    
    # Turkey (European part + popular destinations)
    'IST',  # Istanbul
    'SAW',  # Istanbul Sabiha
    'AYT',  # Antalya
    'DLM',  # Dalaman
    'BJV',  # Bodrum
    'ESB',  # Ankara
    'ADB',  # Izmir
    'TZX',  # Trabzon
    'GZT',  # Gaziantep
    
    # Montenegro
    'TGD',  # Podgorica
    'TIV',  # Tivat
    
    # Albania
    'TIA',  # Tirana
    
    # North Macedonia
    'SKP',  # Skopje
    
    # Bulgaria
    'SOF',  # Sofia
    'BOJ',  # Burgas
    'VAR',  # Varna
    'PDV',  # Plovdiv
    
    # Serbia
    'BEG',  # Belgrade
    'INI',  # Niš
    
    # Bosnia and Herzegovina
    'SJJ',  # Sarajevo
    'BNX',  # Banja Luka
    'OMO',  # Mostar
    
    # Slovenia (warmer southern regions)
    'LJU',  # Ljubljana
    
    # Southern France (warm regions)
    'NCE',  # Nice
    'MRS',  # Marseille
    'TLS',  # Toulouse
    'MPL',  # Montpellier
    'CCF',  # Carcassonne
    'PGF',  # Perpignan
    'BIA',  # Bastia, Corsica
    'AJA',  # Ajaccio, Corsica
]

# Example usage:
if __name__ == "__main__":

    start_date = "2025-10-06"
    end_date = "2025-10-09"
    # Example 1: Search for warm destinations
    print("🌅 Searching for warm destinations...")
    search_oneway_flights(
        origin_airports=['KUN', 'VNO'],
        destinations=WARM_AIRPORTS,
        max_price=200,
        start_date=start_date,
        end_date=end_date,
        departure_time_from="06:00",
        departure_time_to="22:00",
        sort_by="price"
    )
    
    print("\n" + "=" * 100 + "\n")
    
    # Example 2: Search for specific countries
    print("🇪🇸 Searching for Spain and Italy...")
    search_oneway_flights(
        origin_airports=['KUN', 'VNO'],
        destinations=['ES', 'IT'],
        max_price=150,
        start_date=start_date,
        end_date=end_date,
        sort_by="destination"
    )
    
    print("\n" + "=" * 100 + "\n")
    
    # Example 3: Search all destinations
    print("🌍 Searching all destinations...")
    search_oneway_flights(
        max_price=100,
        start_date=start_date,
        end_date=end_date,
        sort_by="price"
    )
