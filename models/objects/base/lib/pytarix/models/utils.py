'''Contains a logging function - TODO - REMOVE FOR PRODUCTION'''
GLOBAL_LOGS=True
def log(s):
    '''Prints only if GLOBAL_LOGS'''
    if GLOBAL_LOGS:
        print(s)